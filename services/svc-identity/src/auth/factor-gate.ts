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
  readonly mfa: boolean;
  readonly privileged: boolean;
  readonly delegated?: boolean;
  readonly sessionId?: string | undefined;
  readonly stepUpVerified?: boolean;
}

export function factorActor(
  principal: {
    readonly userId: string;
    readonly mfa: boolean;
    readonly scopes: readonly string[];
    readonly kid?: string | undefined;
    readonly sub_account?: string | undefined;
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

function refuseDelegated(actor: FactorActor): void {
  if (actor.delegated) {
    throw new AuthError('Sign in yourself to change two-factor settings; an API key or sub-account cannot', 'auth.mfa_required');
  }
}

export async function readSecondFactor(sql: Queryable, userId: string): Promise<boolean> {
  const rows = FactorGateRow.array().parse(await sql`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);
  if (!rows[0]) throw new AuthError('User not found', 'auth.not_found');
  return accountHasSecondFactor(rows[0]);
}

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
  await assertFactorAddOpen(sql, userId);
  checkMayAddFactor(rows[0], actor);
}

// A self-freeze is lifted with a second factor, so no factor may be added while one holds (#15476).
export async function assertFactorAddOpen(sql: Queryable, userId: string): Promise<void> {
  await assertNotSecurityLocked(sql, userId);
  const frozen = await sql`SELECT 1 FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen'`;
  if (frozen.length > 0) throw new AuthError('You froze this account', 'identity.account_frozen_self');
}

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

export function assertMayRemoveFactor(actor: FactorActor): void {
  refuseDelegated(actor);
  if (!actor.stepUpVerified) throw new SecurityStepUpError('identity.step_up_required');
}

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
  if (
    err.code !== 'auth.mfa_required' &&
    err.code !== 'identity.account_frozen_self' &&
    err.code !== 'auth.privileged_enrolment_requires_invite'
  )
    return null;
  return new TRPCError({ code: 'FORBIDDEN', message: userCopy(err.code), cause: err });
}
