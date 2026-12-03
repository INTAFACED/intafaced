/**
 * Who may add or remove a second factor (TOTP, passkey).
 *
 * THE HOLES THIS CLOSES.
 *   1. A stolen password gives a non-MFA session on a passkey-only account, and must
 *      not be able to enrol a second factor or touch existing ones.
 *   2. A stolen live `mfa: true` session (without the passkey or authenticator app)
 *      must not become lasting control of the account's security settings: adding a
 *      passkey, removing a passkey, or adding TOTP on an account that already has a
 *      second factor cannot pass on the session's `mfa` claim alone, and must stop
 *      while a security lock holds.
 *
 * THE RULE.
 *   · An API-key (`kid`) or sub-account (`sub_account`) principal may never add or
 *     remove a factor, not even the first one: it is not a person at a keyboard, and
 *     a leaked key must not mint a sign-in factor.
 *   · While the account's security lock holds (`account_security_locks`), every add
 *     or remove refuses with `identity.security_locked` and leaves `webauthn_creds`
 *     and `totp_secret` unchanged. Checked both before spending any step-up approval
 *     and again under `SELECT … FOR UPDATE` in the writer's transaction.
 *   · The account already has any second factor (TOTP enrolled or >= 1 passkey):
 *     adding a passkey, enrolling TOTP, or removing a passkey requires a fresh,
 *     action-bound customer step-up (`identity.step_up.passkey_add`,
 *     `identity.step_up.totp_add`, `identity.step_up.passkey_remove`), checked with
 *     `assertHeld` on phase-1 doors and consumed once with `require` on write doors.
 *     Missing or unverified step-up refuses with `identity.step_up_required` — even
 *     when the session carries `mfa: true`.
 *   · The account has NO second factor: a password session may enrol the FIRST
 *     factor, so a new customer can turn two-factor on — EXCEPT for privileged
 *     identities (founders, anything carrying an `admin:*` scope), which refuse with
 *     `auth.privileged_enrolment_requires_invite`. Their first factor must come
 *     through an invite-gated path, not a password.
 *   · Removing a passkey always requires a fresh `identity.step_up.passkey_remove`
 *     approval, refused before any credential lookup so it cannot probe ids.
 *
 * "Has no factor" and the security lock are re-read under `SELECT … FOR UPDATE` on
 * the user row in the SAME transaction as the write, so two parallel first-factor
 * enrolments serialise (the second sees the first's factor and refuses
 * `identity.step_up_required`) and a racing security lock cannot interleave.
 */
import type { Queryable } from '@intafaced/db';
import { TRPCError } from '@intafaced/contracts/trpc';
import { z } from 'zod';
import { userCopy } from '../user-copy.js';
import { AuthError } from './auth-service.js';
import { assertNotSecurityLocked, SecurityLockError } from './security-lock.js';
import { SecurityStepUpError, type SecurityStepUp, type SecurityStepUpPrincipal } from './security-step-up.js';

export const FactorGateRow = z.object({
  totp_secret: z.string().nullable(),
  webauthn_creds: z.unknown(),
});

export interface FactorActor {
  /** The session's `mfa` claim (used for privileged first-factor invites and non-factor doors). */
  readonly mfa: boolean;
  /** Founder / admin-scope identity: password-only first-factor enrolment is refused. */
  readonly privileged: boolean;
  /** API-key or sub-account principal: every factor change is refused. */
  readonly delegated?: boolean;
  /** The session doing the enrolling. Kept alive when TOTP enrolment revokes the account's other sessions. */
  readonly sessionId?: string | undefined;
  /** True only after `SecurityStepUp` verified/consumed a fresh action-bound approval for this call. */
  readonly stepUpVerified?: boolean;
}

/** Derive the actor from a verified principal. `privilegedUserIds` is the founder pair. */
export function factorActor(
  principal: {
    readonly userId: string;
    readonly mfa: boolean;
    readonly scopes: readonly string[];
    readonly kid?: string | undefined;
    readonly sub_account?: string | undefined;
    /** The access token's session claim. */
    readonly sid?: string | undefined;
  },
  privilegedUserIds: readonly string[] = [],
): FactorActor {
  const id = principal.userId.toLowerCase();
  return {
    mfa: principal.mfa === true,
    privileged: privilegedUserIds.some((p) => p.toLowerCase() === id) || principal.scopes.some((s) => s.startsWith('admin:')),
    delegated: Boolean(principal.kid) || Boolean(principal.sub_account),
    sessionId: principal.sid,
  };
}

export function accountHasSecondFactor(row: { totp_secret: string | null; webauthn_creds: unknown }): boolean {
  return Boolean(row.totp_secret) || (Array.isArray(row.webauthn_creds) && row.webauthn_creds.length > 0);
}

export function refuseDelegated(actor: FactorActor): void {
  if (actor.delegated) {
    throw new AuthError('Sign in yourself to change two-factor settings; an API key or sub-account cannot', 'auth.mfa_required');
  }
}

/** Unlocked read of whether `userId` already has any second factor. Throws `auth.not_found` if absent. */
export async function readSecondFactor(sql: Queryable, userId: string): Promise<boolean> {
  const rows = FactorGateRow.array().parse(await sql`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);
  if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
  return accountHasSecondFactor(rows[0]);
}

/**
 * Throws unless `actor` may add a factor to `userId` and no security lock holds.
 * With `lock`, takes the row lock the caller's write then relies on; `sql` MUST
 * then be the writer's own transaction, or the lock is released before the write.
 */
export async function assertMayAddFactor(sql: Queryable, userId: string, actor: FactorActor, lock: boolean): Promise<void> {
  refuseDelegated(actor);
  const rows = lock
    ? await sql<
        Array<{ totp_secret: string | null; webauthn_creds: unknown }>
      >`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId} FOR UPDATE`
    : await sql<
        Array<{ totp_secret: string | null; webauthn_creds: unknown }>
      >`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId}`;
  if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
  await assertNotSecurityLocked(sql, userId);
  checkMayAddFactor(rows[0], actor);
}

/** The rule itself, on a row the caller already read (and, for writes, locked). */
export function checkMayAddFactor(row: { totp_secret: string | null; webauthn_creds: unknown }, actor: FactorActor): void {
  refuseDelegated(actor);
  if (accountHasSecondFactor(row)) {
    if (!actor.stepUpVerified) throw new SecurityStepUpError('identity.step_up_required');
    return;
  }
  if (actor.privileged && !actor.mfa) {
    throw new AuthError('This account needs an invite to enrol its first two-factor method', 'auth.privileged_enrolment_requires_invite');
  }
}

/** Removing any factor needs a fresh action-bound step-up. Call before touching the row. */
export function assertMayRemoveFactor(actor: FactorActor): void {
  refuseDelegated(actor);
  if (!actor.stepUpVerified) throw new SecurityStepUpError('identity.step_up_required');
}

/**
 * Router pre-check for adding a passkey or enrolling TOTP:
 * delegated refusal -> security lock -> if account already has a second factor, fresh step-up.
 * Returns an actor carrying `stepUpVerified: true` once verified so the locked transaction trusts it.
 */
export async function gateAddFactor(params: {
  readonly hasSecondFactor: () => Promise<boolean>;
  readonly assertUnlocked: () => Promise<void>;
  readonly actor: FactorActor;
  readonly principal: SecurityStepUpPrincipal;
  readonly stepUp?: SecurityStepUp | undefined;
  readonly mode: 'assertHeld' | 'require';
  readonly scope: 'identity.step_up.passkey_add' | 'identity.step_up.totp_add';
  readonly fields: Readonly<Record<string, string>>;
  readonly clientRequestId?: string | undefined;
  readonly stepUpApprovalId?: string | null | undefined;
}): Promise<FactorActor> {
  refuseDelegated(params.actor);
  await params.assertUnlocked();
  const hasFactor = await params.hasSecondFactor();
  if (!hasFactor) {
    if (params.actor.privileged && !params.actor.mfa) {
      throw new AuthError('This account needs an invite to enrol its first two-factor method', 'auth.privileged_enrolment_requires_invite');
    }
    return params.actor;
  }
  if (!params.stepUp || !params.stepUpApprovalId || !params.clientRequestId) {
    throw new SecurityStepUpError('identity.step_up_required');
  }
  await params.stepUp[params.mode](params.principal, params.scope, params.fields, params.stepUpApprovalId);
  return { ...params.actor, stepUpVerified: true };
}

/**
 * Router pre-check for removing a passkey:
 * delegated refusal -> security lock -> fresh `identity.step_up.passkey_remove` step-up.
 */
export async function gateRemoveFactor(params: {
  readonly assertUnlocked: () => Promise<void>;
  readonly actor: FactorActor;
  readonly principal: SecurityStepUpPrincipal;
  readonly stepUp?: SecurityStepUp | undefined;
  readonly credentialId: string;
  readonly clientRequestId?: string | undefined;
  readonly stepUpApprovalId?: string | null | undefined;
}): Promise<FactorActor> {
  refuseDelegated(params.actor);
  await params.assertUnlocked();
  if (!params.stepUp || !params.stepUpApprovalId || !params.clientRequestId) {
    throw new SecurityStepUpError('identity.step_up_required');
  }
  await params.stepUp.require(
    params.principal,
    'identity.step_up.passkey_remove',
    { credentialId: params.credentialId, clientRequestId: params.clientRequestId },
    params.stepUpApprovalId,
  );
  return { ...params.actor, stepUpVerified: true };
}

/**
 * Factor-gate, step-up and security-lock refusals as tRPC errors, or null for anything else.
 *
 * Never 401: the customer app treats every 401 as "session expired" and signs the person out,
 * whereas a missing step-up or active security lock is a typed precondition failure (412) and
 * a delegated/privileged refusal is 403. The typed code travels in `cause.code`.
 */
export function factorGateTrpcError(err: unknown): TRPCError | null {
  if (err instanceof SecurityStepUpError) {
    return new TRPCError({
      code: err.code === 'identity.delegated_refused' ? 'FORBIDDEN' : 'PRECONDITION_FAILED',
      message: userCopy(err.code),
      cause: err,
    });
  }
  if (err instanceof SecurityLockError) {
    return new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: userCopy(err.code),
      cause: err.unlocksAt ? { code: err.code, unlocksAt: err.unlocksAt.toISOString() } : { code: err.code },
    });
  }
  if (!(err instanceof AuthError)) return null;
  if (err.code !== 'auth.mfa_required' && err.code !== 'auth.privileged_enrolment_requires_invite') return null;
  return new TRPCError({ code: 'FORBIDDEN', message: userCopy(err.code), cause: err });
}
