import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { transaction, type Queryable } from '@intafaced/db';
import { founderChangeHash } from '@intafaced/contracts/founder-change-hash';
import type { Context } from '@intafaced/contracts';
import type { SupportRecoveryCase } from '@intafaced/contracts/identity';
import type { Sql } from 'postgres';
import { syncNavigatorSessionClosed } from '../agents/navigator-session-projection-sync.js';
import { maskEmail } from '../ops/account-directory.js';
import { sqlCasConsume, sqlGetApprovalForUpdate } from './action-approval-store.js';
import { queueMail, waitToClearSecondSteps } from './mfa-reset.js';
import type { PasswordResetMail } from './password-reset.js';
import { revokeAllApiKeys } from './revoke-all-api-keys.js';
import { assertNotSecurityLocked } from './security-lock.js';

const SUPPORT_RECOVERY_ACTION_TYPE = 'identity.support_recovery_link';
export const SUPPORT_RECOVERY_TARGET_SERVICE = 'svc-identity';
const SUPPORT_RECOVERY_VERSION = '1';

const MAX_LINK_TTL_SECONDS = 86_400;
const CASE_SESSIONS_LIMIT = 20;

export type SupportRecoveryErrorCode =
  | 'operator.denied'
  | 'mfa.required'
  | 'identity.support_recovery_not_found'
  | 'identity.support_recovery_self'
  | 'identity.support_recovery_account_inactive'
  | 'identity.support_recovery_no_proved_address'
  | 'identity.support_recovery_request_reused'
  | 'identity.support_recovery_not_open'
  | 'identity.support_recovery_approval_required'
  | 'identity.support_recovery_link_invalid'
  | 'identity.support_recovery_unconfigured'
  | 'identity.security_lock_approval_required'
  | 'auth.codes_unwired'
  | 'vendor.email';

export class SupportRecoveryError extends Error {
  constructor(readonly code: SupportRecoveryErrorCode) {
    super(code);
    this.name = 'SupportRecoveryError';
  }
}

export interface SupportRecoveryDeps {
  readonly sql: Sql;
  readonly mail: PasswordResetMail | undefined;
  readonly linkTtlSeconds: number | undefined;
  /** Between the link and the moment the second step goes: the same wait as for a reset by mail. Undefined: the owner set none, and no link goes out. */
  readonly waitSeconds: number | undefined;
  readonly subjectKey: string | undefined;
  readonly now: () => Date;
  readonly afterCommit?: (() => void | Promise<void>) | undefined;
}

export type SupportRecoveryState = 'open' | 'link_sent' | 'used' | 'cancelled' | 'expired';

export type SupportRecoveryCaseView = SupportRecoveryCase;

function supportRecoveryPayloadHash(userId: string, caseId: string): string {
  return founderChangeHash({ userId: userId.toLowerCase(), caseId: caseId.toLowerCase() }, SUPPORT_RECOVERY_VERSION);
}

export type Operator = { readonly userId: string; readonly sessionId: string };

export function requireOperator(context: Context): Operator {
  const principal = context.principal;
  if (!principal || context.service !== null || principal.kid || principal.sub_account || !principal.scopes.includes('admin:write')) {
    throw new SupportRecoveryError('operator.denied');
  }
  if (principal.mfa !== true) throw new SupportRecoveryError('mfa.required');
  return { userId: principal.userId.toLowerCase(), sessionId: principal.sid };
}

export async function lockOperatorSession(tx: Queryable, actor: Operator, now: Date): Promise<void> {
  const [session] = await tx<Array<{ revoked: boolean; mfa: boolean; expires_at: Date }>>`
    SELECT revoked, mfa, expires_at FROM sessions WHERE id = ${actor.sessionId} AND user_id = ${actor.userId} FOR UPDATE`;
  if (!session || session.revoked || session.expires_at.getTime() <= now.getTime()) throw new SupportRecoveryError('operator.denied');
  if (!session.mfa) throw new SupportRecoveryError('mfa.required');
}

/** Uses up an approval that somebody else gave for exactly this, about this account. Null: there is none, and nothing was used up. */
export async function consumeSecondPerson(
  tx: Queryable,
  actor: Operator,
  want: {
    readonly approvalId: string;
    readonly actionType: string;
    readonly userId: string;
    readonly expectedVersion: string;
    readonly payloadHash: string;
    readonly requestId: string;
    readonly now: Date;
  },
): Promise<string | null> {
  const approval = await sqlGetApprovalForUpdate(tx, want.approvalId);
  const requester = approval?.requesterId.toLowerCase();
  const approver = approval?.approverId?.toLowerCase() ?? null;
  const bound =
    approval !== null &&
    approval.status === 'APPROVED' &&
    approval.kind !== 'same_person' &&
    approval.actionType === want.actionType &&
    approval.targetService === SUPPORT_RECOVERY_TARGET_SERVICE &&
    approval.targetId.toLowerCase() === want.userId &&
    approval.expectedVersion === want.expectedVersion &&
    approval.payloadHash === want.payloadHash &&
    requester === actor.userId &&
    approver !== null &&
    approver !== requester &&
    approver !== want.userId &&
    approval.expiresAt.getTime() > want.now.getTime();
  if (!bound || approval === null || approver === null) return null;
  const consumed = await sqlCasConsume(tx, {
    approvalId: approval.approvalId,
    operationId: approval.operationId,
    payloadHash: approval.payloadHash,
    targetService: approval.targetService,
    targetId: approval.targetId,
    expectedVersion: approval.expectedVersion,
    now: want.now,
    requestId: want.requestId,
    consumedByService: SUPPORT_RECOVERY_TARGET_SERVICE,
    consumedByPrincipal: actor.userId,
  });
  return consumed ? approver : null;
}

function tokenHash(key: string, token: string): string {
  return createHmac('sha256', key).update(`support-recovery:${token}`).digest('hex');
}

function usableWait(deps: SupportRecoveryDeps): number {
  const wait = deps.waitSeconds;
  if (wait === undefined || !Number.isInteger(wait) || wait < 0) throw new SupportRecoveryError('identity.support_recovery_unconfigured');
  return wait;
}

function usableKey(deps: SupportRecoveryDeps): string | undefined {
  return deps.subjectKey && deps.subjectKey.length >= 32 ? deps.subjectKey : undefined;
}

type CaseRow = {
  id: string;
  user_id: string;
  state: SupportRecoveryState;
  reason: string;
  opened_by: string;
  open_request_id: string;
  approved_by: string | null;
  link_sent_at: Date | null;
  link_expires_at: Date | null;
  used_at: Date | null;
  closed_at: Date | null;
  created_at: Date;
  expired: boolean;
};

const CASE_COLUMNS = `id, user_id, state, reason, opened_by, open_request_id, approved_by, link_sent_at, link_expires_at, used_at,
  closed_at, created_at, (state = 'link_sent' AND link_expires_at <= clock_timestamp()) AS expired`;

type AccountRow = { handle: string; status: string; email: string | null; email_verified_at: Date | null };

async function caseView(tx: Queryable, row: CaseRow, actor: Operator): Promise<SupportRecoveryCaseView> {
  await tx`
    INSERT INTO operator_read_audit (audit_id, actor_id, kind, query_hash)
    VALUES (${randomUUID()}, ${actor.userId}, 'session_list', ${createHash('sha256').update(row.user_id).digest('hex')})`;
  const [account] = await tx<AccountRow[]>`SELECT handle, status, email, email_verified_at FROM users WHERE id = ${row.user_id}`;
  const sessions = await tx<Array<{ device: string | null; created_at: Date; last_used_at: Date }>>`
    SELECT device, created_at, last_used_at FROM sessions
    WHERE user_id = ${row.user_id} AND revoked = false AND expires_at > now()
    ORDER BY last_used_at DESC, id DESC LIMIT ${CASE_SESSIONS_LIMIT}`;
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return {
    caseId: row.id,
    userId: row.user_id,
    handle: account?.handle ?? '',
    state: row.expired ? 'expired' : row.state,
    reason: row.reason,
    openedBy: row.opened_by,
    openedAt: row.created_at.toISOString(),
    approvedBy: row.approved_by,
    linkSentAt: iso(row.link_sent_at),
    linkExpiresAt: iso(row.link_expires_at),
    usedAt: iso(row.used_at),
    closedAt: iso(row.closed_at),
    contact: {
      email: account?.email ? maskEmail(account.email) : null,
      emailProved: Boolean(account?.email && account.email_verified_at),
    },
    sessions: sessions.map((s) => ({ deviceLabel: s.device, created: s.created_at.toISOString(), lastSeen: s.last_used_at.toISOString() })),
    approvalProposal: {
      actionType: SUPPORT_RECOVERY_ACTION_TYPE,
      targetService: SUPPORT_RECOVERY_TARGET_SERVICE,
      targetId: row.user_id,
      expectedVersion: SUPPORT_RECOVERY_VERSION,
      payloadHash: supportRecoveryPayloadHash(row.user_id, row.id),
    },
  };
}

async function lockCase(tx: Queryable, caseId: string): Promise<CaseRow | undefined> {
  const [row] = await tx<CaseRow[]>`SELECT ${tx.unsafe(CASE_COLUMNS)} FROM support_recovery_cases WHERE id = ${caseId} FOR UPDATE`;
  return row;
}

export async function openSupportRecoveryCase(
  deps: SupportRecoveryDeps,
  context: Context,
  input: { userId: string; reason: string; requestId: string },
): Promise<SupportRecoveryCaseView> {
  const actor = requireOperator(context);
  const userId = input.userId.trim().toLowerCase();
  const reason = input.reason.trim();
  const requestId = input.requestId.trim();
  if (userId === actor.userId) throw new SupportRecoveryError('identity.support_recovery_self');
  return transaction(deps.sql, async (tx) => {
    await lockOperatorSession(tx, actor, deps.now());
    const [prior] = await tx<CaseRow[]>`
      SELECT ${tx.unsafe(CASE_COLUMNS)} FROM support_recovery_cases WHERE opened_by = ${actor.userId} AND open_request_id = ${requestId}`;
    if (prior) {
      if (prior.user_id !== userId || prior.reason !== reason) throw new SupportRecoveryError('identity.support_recovery_request_reused');
      return caseView(tx, prior, actor);
    }
    const [account] = await tx<AccountRow[]>`SELECT handle, status, email, email_verified_at FROM users WHERE id = ${userId} FOR UPDATE`;
    if (!account) throw new SupportRecoveryError('identity.support_recovery_not_found');
    if (account.status !== 'active') throw new SupportRecoveryError('identity.support_recovery_account_inactive');
    if (!account.email || !account.email_verified_at) throw new SupportRecoveryError('identity.support_recovery_no_proved_address');
    await tx`UPDATE support_recovery_cases SET state = 'expired', updated_at = clock_timestamp()
      WHERE user_id = ${userId} AND state = 'link_sent' AND link_expires_at <= clock_timestamp()`;
    const [open] = await tx<CaseRow[]>`
      SELECT ${tx.unsafe(CASE_COLUMNS)} FROM support_recovery_cases WHERE user_id = ${userId} AND state IN ('open', 'link_sent')`;
    if (open) return caseView(tx, open, actor);
    const [row] = await tx<CaseRow[]>`
      INSERT INTO support_recovery_cases (user_id, state, reason, opened_by, open_request_id)
      VALUES (${userId}, 'open', ${reason}, ${actor.userId}, ${requestId})
      RETURNING ${tx.unsafe(CASE_COLUMNS)}`;
    return caseView(tx, row!, actor);
  });
}

export async function readSupportRecoveryCase(
  deps: SupportRecoveryDeps,
  context: Context,
  caseId: string,
): Promise<SupportRecoveryCaseView> {
  const actor = requireOperator(context);
  return transaction(deps.sql, async (tx) => {
    await lockOperatorSession(tx, actor, deps.now());
    const [row] = await tx<CaseRow[]>`SELECT ${tx.unsafe(CASE_COLUMNS)} FROM support_recovery_cases WHERE id = ${caseId}`;
    if (!row) throw new SupportRecoveryError('identity.support_recovery_not_found');
    return caseView(tx, row, actor);
  });
}

export async function sendSupportRecoveryLink(
  deps: SupportRecoveryDeps,
  context: Context,
  input: { caseId: string; approvalId: string },
): Promise<SupportRecoveryCaseView> {
  const actor = requireOperator(context);
  const ttl = deps.linkTtlSeconds;
  const key = usableKey(deps);
  if (ttl === undefined || !Number.isInteger(ttl) || ttl < 1 || ttl > MAX_LINK_TTL_SECONDS) {
    throw new SupportRecoveryError('identity.support_recovery_unconfigured');
  }
  usableWait(deps);
  if (key === undefined) throw new SupportRecoveryError('auth.codes_unwired');
  if (!deps.mail) throw new SupportRecoveryError('vendor.email');
  const approvalId = input.approvalId.trim();
  const view = await transaction(deps.sql, async (tx) => {
    await lockOperatorSession(tx, actor, deps.now());
    const [named] = await tx<Array<{ user_id: string }>>`SELECT user_id FROM support_recovery_cases WHERE id = ${input.caseId}`;
    if (!named) throw new SupportRecoveryError('identity.support_recovery_not_found');
    const [account] = await tx<
      AccountRow[]
    >`SELECT handle, status, email, email_verified_at FROM users WHERE id = ${named.user_id} FOR UPDATE`;
    const row = await lockCase(tx, input.caseId);
    if (!row) throw new SupportRecoveryError('identity.support_recovery_not_found');
    if (row.opened_by !== actor.userId) throw new SupportRecoveryError('operator.denied');
    if (row.state === 'link_sent' && !row.expired) return caseView(tx, row, actor);
    if (row.state !== 'open') throw new SupportRecoveryError('identity.support_recovery_not_open');
    if (!account || account.status !== 'active') throw new SupportRecoveryError('identity.support_recovery_account_inactive');
    if (!account.email || !account.email_verified_at) throw new SupportRecoveryError('identity.support_recovery_no_proved_address');
    await assertNotSecurityLocked(tx, row.user_id);

    const now = deps.now();
    const approver = await consumeSecondPerson(tx, actor, {
      approvalId,
      actionType: SUPPORT_RECOVERY_ACTION_TYPE,
      userId: row.user_id,
      expectedVersion: SUPPORT_RECOVERY_VERSION,
      payloadHash: supportRecoveryPayloadHash(row.user_id, row.id),
      requestId: `support-recovery:${row.id}`,
      now,
    });
    if (approver === null) throw new SupportRecoveryError('identity.support_recovery_approval_required');

    const token = randomBytes(32).toString('base64url');
    const [sent] = await tx<CaseRow[]>`
      UPDATE support_recovery_cases
      SET state = 'link_sent', approval_id = ${approvalId}, approved_by = ${approver}, token_hash = ${tokenHash(key, token)},
        link_sent_at = clock_timestamp(), link_expires_at = clock_timestamp() + make_interval(secs => ${ttl}),
        updated_at = clock_timestamp()
      WHERE id = ${row.id}
      RETURNING ${tx.unsafe(CASE_COLUMNS)}`;
    await queueMail(tx, {
      userId: row.user_id,
      key: `support-recovery:${row.id}`,
      purpose: 'support-recovery',
      recipient: account.email,
      code: token,
      expiresAt: sent!.link_expires_at!,
      now,
    });
    return caseView(tx, sent!, actor);
  });
  await deps.afterCommit?.();
  return view;
}

export async function cancelSupportRecoveryCase(
  deps: SupportRecoveryDeps,
  context: Context,
  caseId: string,
): Promise<SupportRecoveryCaseView> {
  const actor = requireOperator(context);
  return transaction(deps.sql, async (tx) => {
    await lockOperatorSession(tx, actor, deps.now());
    const row = await lockCase(tx, caseId);
    if (!row) throw new SupportRecoveryError('identity.support_recovery_not_found');
    if (row.state !== 'open' && row.state !== 'link_sent') return caseView(tx, row, actor);
    const [closed] = await tx<CaseRow[]>`
      UPDATE support_recovery_cases SET state = 'cancelled', closed_by = ${actor.userId}, closed_at = clock_timestamp(),
        updated_at = clock_timestamp()
      WHERE id = ${row.id} RETURNING ${tx.unsafe(CASE_COLUMNS)}`;
    return caseView(tx, closed!, actor);
  });
}

/**
 * Whoever holds the link gets nothing at once. Every sign-in, device and key ends right away. What the person proves themselves by goes after the wait,
 * and until then any of it that is used once at a sign-in stops the whole thing (`stopMfaResetByProof`), and so does a freeze.
 */
export async function redeemSupportRecoveryLink(
  deps: SupportRecoveryDeps,
  input: { token: string },
): Promise<{ recovered: true; secondStepEndsAt: string }> {
  const key = usableKey(deps);
  if (key === undefined) throw new SupportRecoveryError('auth.codes_unwired');
  const waitSeconds = usableWait(deps);
  const token = input.token.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new SupportRecoveryError('identity.support_recovery_link_invalid');
  const hash = tokenHash(key, token);
  const { ended, endsAt } = await transaction(deps.sql, async (tx) => {
    const [found] = await tx<Array<{ user_id: string }>>`SELECT user_id FROM support_recovery_cases WHERE token_hash = ${hash}`;
    if (!found) throw new SupportRecoveryError('identity.support_recovery_link_invalid');
    const [account] = await tx<AccountRow[]>`
      SELECT handle, status, email, email_verified_at FROM users WHERE id = ${found.user_id} FOR UPDATE`;
    const [row] = await tx<CaseRow[]>`
      SELECT ${tx.unsafe(CASE_COLUMNS)} FROM support_recovery_cases WHERE token_hash = ${hash} FOR UPDATE`;
    if (!row || row.state !== 'link_sent' || row.expired) throw new SupportRecoveryError('identity.support_recovery_link_invalid');
    if (!account || account.status !== 'active') throw new SupportRecoveryError('identity.support_recovery_link_invalid');
    await assertNotSecurityLocked(tx, row.user_id);

    await tx`UPDATE support_recovery_cases SET state = 'used', used_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE id = ${row.id}`;
    await tx`UPDATE trusted_devices SET removed_at = now() WHERE user_id = ${row.user_id} AND removed_at IS NULL`;
    const sessions = await tx<Array<{ id: string }>>`
      UPDATE sessions SET revoked = true WHERE user_id = ${row.user_id} AND revoked = false RETURNING id`;
    await revokeAllApiKeys(tx, row.user_id, row.user_id, 'support');
    const now = deps.now();
    const at = await waitToClearSecondSteps(tx, { userId: row.user_id, waitSeconds, now });
    if (account.email && account.email_verified_at) {
      await queueMail(tx, {
        userId: row.user_id,
        key: `support-recovery-used:${row.id}`,
        purpose: 'support-recovery-used',
        recipient: account.email,
        code: null,
        expiresAt: now,
        now,
      });
    }
    return { ended: sessions.map((session) => session.id), endsAt: at };
  });
  for (const sessionId of ended) await syncNavigatorSessionClosed(deps.sql, sessionId);
  await deps.afterCommit?.();
  return { recovered: true, secondStepEndsAt: endsAt.toISOString() };
}
