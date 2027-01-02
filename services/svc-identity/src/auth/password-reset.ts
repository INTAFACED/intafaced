import { createHmac } from 'node:crypto';
import { transaction } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { AuthError } from './auth-service.js';
import { checkMailSourceCap, lockMailSource, mailSourceHash, publishedSourceRateMax, recordMailSourceAttempt } from './mail-source-cap.js';
import { maskEmail } from '../ops/account-directory.js';
import { recordPasswordChange } from './password-changed-notice.js';
import { recordPasswordRenewedByMail } from './freeze-link.js';
import { assertNotSecurityLocked } from './security-lock.js';
import {
  assertPasswordNotBreached,
  assertPasswordShape,
  assertPasswordNotIdentity,
  dummyPasswordHash,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
  WeakPasswordError,
} from './passwords.js';

const MAX_TTL_SECONDS = 86_400;

export type MailLang = 'en' | 'es';

export interface PasswordResetMail {
  send(message: {
    readonly email: string;
    readonly code: string;
    readonly expiresAt: Date;
    readonly purpose?: MailPurpose;
    readonly pin?: string;
    readonly handle?: string;
    readonly userId?: string;
    readonly antiPhishingCode?: string;
    readonly detail?: string;
    readonly freezeToken?: string;
    /** Left out: English. */
    readonly lang?: MailLang;
  }): Promise<void>;
}

export type MailPurpose =
  | 'password-reset'
  | 'email-confirm'
  | 'email-change'
  | 'email-change-notice'
  | 'reset-no-account'
  | 'handle-recovery'
  | 'handle-recovery-no-account'
  | 'signup-code'
  | 'signup-existing'
  | 'login-code'
  | 'login-no-account'
  | 'new-device-code'
  | 'withdraw-address-approval'
  | 'support-chat-email'
  | 'password-changed'
  | 'mfa-reset-code'
  | 'mfa-reset-started'
  | 'mfa-reset-cancelled'
  | 'mfa-reset-completed'
  | 'factor-changed'
  | 'support-recovery'
  | 'support-recovery-used'
  | 'self-freeze-lift-asked'
  | 'appeal-decided'
  | 'receive-contact-code'
  | 'staff-invite';

export interface PasswordResetDeps {
  readonly sql: Sql;
  readonly mail: PasswordResetMail | undefined;
  readonly ttlSeconds: number | undefined;
  readonly maxAttempts?: number | undefined;
  readonly requestMax?: number | undefined;
  readonly requestWindowSeconds?: number | undefined;
  readonly sourceRequestMax?: number | undefined;
  readonly subjectKey?: string | undefined;
  readonly notifyUnknown?: boolean | undefined;
  readonly now: () => Date;
  readonly log: { warn(obj: Record<string, unknown>, msg: string): void };
  readonly afterCommit?: (() => void | Promise<void>) | undefined;
}

export function publishedPasswordResetTtlSeconds(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > MAX_TTL_SECONDS) return undefined;
  return value;
}

const INVALID_PROOF = 'That reset code is not valid. Request a new one.';
const MAIL_OFF = 'Email delivery is switched off in this build, so a reset code cannot be sent. Nothing was sent.';
const LOCKED = 'Too many wrong codes. Try again later.';
const UNWIRED = 'Password reset is not available yet';

function normalizeEmail(email: string): string {
  return email.trim();
}

async function rejectInvalidProof(newPassword: string): Promise<never> {
  await verifyPassword(await dummyPasswordHash(), newPassword);
  throw new AuthError(INVALID_PROOF, 'auth.reset_proof_invalid');
}

type Budget = {
  readonly ttlSeconds: number;
  readonly maxAttempts: number;
  readonly requestMax: number;
  readonly requestWindowSeconds: number;
  readonly sourceRequestMax: number;
  readonly subjectKey: string;
};

function intIn(value: number | undefined, max: number): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < 1 || value > max) return undefined;
  return value;
}

function requireBudget(deps: PasswordResetDeps): Budget {
  const ttlSeconds = publishedPasswordResetTtlSeconds(deps.ttlSeconds);
  const maxAttempts = intIn(deps.maxAttempts, 5);
  const requestMax = intIn(deps.requestMax, 1_000);
  const requestWindowSeconds = intIn(deps.requestWindowSeconds, MAX_TTL_SECONDS);
  const sourceRequestMax = publishedSourceRateMax(deps.sourceRequestMax);
  const subjectKey = deps.subjectKey && deps.subjectKey.length >= 32 ? deps.subjectKey : undefined;
  const missing = [
    ttlSeconds === undefined && 'ttl',
    maxAttempts === undefined && 'attempts',
    requestMax === undefined && 'request-max',
    requestWindowSeconds === undefined && 'request-window',
    sourceRequestMax === undefined && 'source-request-max',
    subjectKey === undefined && 'subject-key',
  ].filter(Boolean);
  if (
    missing.length > 0 ||
    ttlSeconds === undefined ||
    maxAttempts === undefined ||
    requestMax === undefined ||
    requestWindowSeconds === undefined ||
    sourceRequestMax === undefined ||
    subjectKey === undefined
  ) {
    deps.log.warn({ missing }, 'auth.password_reset_unwired');
    throw new AuthError(UNWIRED, 'auth.reset_unwired');
  }
  return {
    ttlSeconds,
    maxAttempts,
    requestMax,
    requestWindowSeconds,
    sourceRequestMax,
    subjectKey,
  };
}

export function flowSubjectHash(subjectKey: string, email: string): string {
  return createHmac('sha256', subjectKey).update(normalizeEmail(email).toLowerCase()).digest('hex');
}

type FlowKind = 'password_reset' | 'handle_recovery';

async function openFlow(
  deps: PasswordResetDeps,
  input: { readonly kind: FlowKind; readonly email: string; readonly sourceIp?: string | undefined },
): Promise<void> {
  const { kind, email, sourceIp } = input;
  const budget = requireBudget(deps);
  const address = normalizeEmail(email);
  const subjectHash = flowSubjectHash(budget.subjectKey, address);
  const sourceHash = mailSourceHash(budget.subjectKey, sourceIp);
  const users = await deps.sql<Array<{ id: string; status: string; email: string; handle: string }>>`
    SELECT id, status, email, handle FROM users WHERE email = ${address}
  `;
  const user = users[0] && users[0].status === 'active' ? users[0] : undefined;
  const now = deps.now();
  const code = generateToken(32);
  const codeHash = hashToken(code);
  const expiresAt = new Date(now.getTime() + budget.ttlSeconds * 1000);
  const since = new Date(now.getTime() - budget.requestWindowSeconds * 1000);
  const known = kind === 'password_reset' ? 'password-reset' : 'handle-recovery';
  const unknown = kind === 'password_reset' ? 'reset-no-account' : 'handle-recovery-no-account';

  const written = await transaction(
    deps.sql,
    async (tx) => {
      await lockMailSource(tx, 'password_reset', sourceHash);
      await tx`SELECT pg_advisory_xact_lock(hashtext(${subjectHash}))`;
      const recent = await tx<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM auth_flows
        WHERE subject_hash = ${subjectHash} AND kind = ${kind} AND created_at > ${since}
      `;
      if ((recent[0]?.n ?? 0) >= budget.requestMax) return { kind: 'target_limit' as const };
      const sourceCap = await checkMailSourceCap(tx, {
        door: 'password_reset',
        sourceHash,
        max: budget.sourceRequestMax,
        windowSeconds: budget.requestWindowSeconds,
        now,
      });
      if (!sourceCap.allowed) return { kind: 'source_limit' as const, retryAfterSeconds: sourceCap.retryAfterSeconds };
      const flow = await tx<Array<{ id: string }>>`
        INSERT INTO auth_flows (kind, subject_hash, user_id, code_hash, status, expires_at, created_at)
        VALUES (
          ${kind}, ${subjectHash}, ${user?.id ?? null}, ${codeHash}, ${user ? 'code_sent' : 'suppressed'}, ${expiresAt}, ${now}
        )
        RETURNING id
      `;
      const sendable = user !== undefined || deps.notifyUnknown === true;
      await tx`
        INSERT INTO mail_outbox (flow_id, purpose, recipient, code, handle, expires_at, status)
        VALUES (
          ${flow[0]!.id}, ${user ? known : unknown}, ${user ? user.email : address},
          ${user && kind === 'password_reset' ? code : null}, ${user && kind === 'handle_recovery' ? user.handle : null},
          ${expiresAt}, ${sendable ? 'pending' : 'suppressed'}
        )
      `;
      await recordMailSourceAttempt(tx, { door: 'password_reset', sourceHash, windowSeconds: budget.requestWindowSeconds, now });
      return { kind: 'written' as const, sendable };
    },
    { isolation: 'read committed' },
  );
  if (written.kind === 'target_limit') {
    throw new AuthError(limitSentence(budget), 'auth.reset_limit', { retryAfterSeconds: budget.requestWindowSeconds });
  }
  if (written.kind === 'source_limit') {
    throw new AuthError('Too many recovery requests from this connection. Nothing was sent. Try again later.', 'auth.reset_limit', {
      retryAfterSeconds: written.retryAfterSeconds,
    });
  }
  if (written.sendable) await deps.afterCommit?.();
}

export interface PasswordResetLimits {
  readonly requestMax: number;
  readonly windowSeconds: number;
  readonly codeSeconds: number;
}

export interface CompletedReset {
  readonly userId: string;
  readonly sessionsRevoked: number;
  readonly noticeTo: string | null;
  readonly changedAt: Date;
}

export function passwordResetLimits(deps: PasswordResetDeps): PasswordResetLimits | null {
  try {
    const budget = requireBudget(deps);
    return { requestMax: budget.requestMax, windowSeconds: budget.requestWindowSeconds, codeSeconds: budget.ttlSeconds };
  } catch {
    return null;
  }
}

function limitSentence(budget: Budget): string {
  return `You can ask for ${budget.requestMax} codes per address in ${windowWords(budget.requestWindowSeconds)}, and that many have been asked for. Nothing was sent. Try again later.`;
}

function windowWords(seconds: number): string {
  if (seconds === 3_600) return 'an hour';
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hours`;
  if (seconds === 60) return 'a minute';
  if (seconds % 60 === 0) return `${seconds / 60} minutes`;
  return `${seconds} seconds`;
}

function requireMail(deps: PasswordResetDeps): void {
  requireBudget(deps);
  if (!deps.mail) throw new AuthError(MAIL_OFF, 'vendor.email');
}

export async function requestPasswordReset(
  deps: PasswordResetDeps,
  input: { email: string; sourceIp?: string | undefined },
): Promise<{ accepted: true }> {
  requireMail(deps);
  await openFlow(deps, { kind: 'password_reset', email: input.email, sourceIp: input.sourceIp });
  return { accepted: true };
}

export async function requestHandleRecovery(
  deps: PasswordResetDeps,
  input: { email: string; sourceIp?: string | undefined },
): Promise<{ accepted: true }> {
  requireMail(deps);
  await openFlow(deps, { kind: 'handle_recovery', email: input.email, sourceIp: input.sourceIp });
  return { accepted: true };
}

export const MAIL_RETRY_CAP = 8;
export const MAIL_RETRY_FIRST_WAIT_MS = 60_000;

const SECURITY_NOTICES = new Set([
  'password-changed',
  'mfa-reset-started',
  'mfa-reset-cancelled',
  'mfa-reset-completed',
  'factor-changed',
  'support-recovery-used',
  'self-freeze-lift-asked',
  'email-change-notice',
]);

/** Goes with a notice to an address nobody had confirmed: whoever reads it may not be the owner, so the mail carries nothing that acts on the account. */
export const UNPROVED_ADDRESS = 'unproved';

export async function relayMailOutbox(
  deps: PasswordResetDeps,
  limit = 25,
): Promise<{ sent: number; undeliverable: number; unknown: number }> {
  const claimed = await deps.sql<
    Array<{
      id: string;
      purpose: string;
      recipient: string;
      code: string | null;
      handle: string | null;
      expires_at: Date;
      user_id: string | null;
      detail: string | null;
      lang: string | null;
    }>
  >`
    WITH due AS (
      SELECT id, code, handle FROM mail_outbox
      WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ${deps.now()})
      ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    UPDATE mail_outbox AS m
    SET status = ${deps.mail ? 'unknown' : 'undeliverable'}, code = NULL, handle = NULL
    FROM due
    WHERE m.id = due.id
    RETURNING m.id, m.purpose, m.recipient, due.code, due.handle, m.expires_at, m.user_id, m.detail, m.lang
  `;
  const out = { sent: 0, undeliverable: 0, unknown: 0 };
  const mail = deps.mail;
  if (!mail) {
    out.undeliverable = claimed.length;
    return out;
  }
  for (const job of claimed) {
    if (job.user_id && !SECURITY_NOTICES.has(job.purpose) && !(await stillOwnAddress(deps.sql, job.user_id, job.recipient))) {
      await deps.sql`UPDATE mail_outbox SET status = 'suppressed' WHERE id = ${job.id}`;
      continue;
    }
    try {
      await mail.send({
        email: job.recipient,
        code: job.code ?? '',
        expiresAt: job.expires_at instanceof Date ? job.expires_at : new Date(job.expires_at),
        purpose: job.purpose as MailPurpose,
        ...(job.handle ? { handle: job.handle } : {}),
        ...(job.user_id && job.detail !== UNPROVED_ADDRESS ? { userId: job.user_id } : {}),
        ...(job.detail ? { detail: job.detail } : {}),
        ...(job.lang === 'es' ? { lang: job.lang } : {}),
      });
      await deps.sql`UPDATE mail_outbox SET status = 'sent', sent_at = ${deps.now()} WHERE id = ${job.id}`;
      out.sent += 1;
    } catch {
      deps.log.warn({ jobId: job.id, purpose: job.purpose }, 'auth.password_reset_delivery_failed');
      if (SECURITY_NOTICES.has(job.purpose)) await retryNotice(deps, job.id);
      out.unknown += 1;
    }
  }
  return out;
}

async function retryNotice(deps: PasswordResetDeps, id: string): Promise<void> {
  const [row] = await deps.sql<Array<{ failed_sends: number }>>`
    UPDATE mail_outbox
    SET failed_sends = failed_sends + 1,
      status = CASE WHEN failed_sends + 1 < ${MAIL_RETRY_CAP} THEN 'pending' ELSE status END,
      next_attempt_at = CASE WHEN failed_sends + 1 < ${MAIL_RETRY_CAP}
        THEN ${deps.now()}::timestamptz + make_interval(secs => ${MAIL_RETRY_FIRST_WAIT_MS / 1000} * power(2, failed_sends))
        ELSE next_attempt_at END
    WHERE id = ${id}
    RETURNING failed_sends
  `;
  const failed = row?.failed_sends ?? MAIL_RETRY_CAP;
  if (failed >= MAIL_RETRY_CAP) deps.log.warn({ jobId: id, failedSends: failed }, 'auth.password_changed_notice_abandoned');
}

async function stillOwnAddress(sql: Sql, userId: string, recipient: string): Promise<boolean> {
  const [user] = await sql<Array<{ status: string; email: string | null; email_verified_at: Date | null }>>`
    SELECT status, email, email_verified_at FROM users WHERE id = ${userId}
  `;
  return user?.status === 'active' && user.email === recipient && user.email_verified_at !== null;
}

const SentAtRow = z.object({ created_at: z.coerce.date() });

export async function resetLinkSentAt(sql: Sql, token: string): Promise<Date | null> {
  const [flow] = SentAtRow.array().parse(
    await sql`
      SELECT created_at FROM auth_flows
      WHERE code_hash = ${hashToken(token)} AND kind = 'password_reset' AND user_id IS NOT NULL
      LIMIT 1
    `,
  );
  return flow?.created_at ?? null;
}

type OpenFlow = { id: string; user_id: string | null; code_hash: string; status: string; attempts: number; expires_at: Date };

export async function completePasswordResetByCode(
  deps: PasswordResetDeps,
  input: { code: string; newPassword: string },
): Promise<CompletedReset> {
  requireBudget(deps);
  const code = input.code.trim();
  if (code.length === 0) return rejectInvalidProof(input.newPassword);
  const [owner] = await deps.sql<Array<{ email: string }>>`
    SELECT u.email FROM auth_flows f JOIN users u ON u.id = f.user_id
    WHERE f.code_hash = ${hashToken(code)} AND f.kind = 'password_reset' AND f.status = 'code_sent'
      AND f.consumed_at IS NULL AND f.expires_at > ${deps.now()}
    LIMIT 1
  `;
  if (!owner) return rejectInvalidProof(input.newPassword);
  return completePasswordReset(deps, { email: owner.email, code, newPassword: input.newPassword });
}

export async function completePasswordReset(
  deps: PasswordResetDeps,
  input: { email: string; code: string; newPassword: string },
): Promise<CompletedReset> {
  const budget = requireBudget(deps);
  const email = normalizeEmail(input.email);
  const code = input.code.trim();
  const codeHash = hashToken(code);
  const now = deps.now();
  const subjectHash = flowSubjectHash(budget.subjectKey, email);
  const open = await deps.sql<OpenFlow[]>`
    SELECT id, user_id, code_hash, status, attempts, expires_at FROM auth_flows
    WHERE subject_hash = ${subjectHash} AND kind = 'password_reset' AND consumed_at IS NULL AND expires_at > ${now}
    ORDER BY created_at DESC
  `;
  const newest = open[0];
  if (!newest || code.length === 0) return rejectInvalidProof(input.newPassword);
  const lockedFor = () => Math.max(1, Math.ceil((new Date(newest.expires_at).getTime() - now.getTime()) / 1000));
  if (newest.status === 'locked' || newest.attempts >= budget.maxAttempts) {
    throw new AuthError(LOCKED, 'auth.too_many_attempts', { retryAfterSeconds: lockedFor() });
  }

  const flow = open.find((row) => row.status === 'code_sent' && row.user_id !== null && row.code_hash === codeHash);
  if (!flow) {
    const counted = await deps.sql<Array<{ attempts: number }>>`
      UPDATE auth_flows
      SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= ${budget.maxAttempts} THEN 'locked' ELSE status END
      WHERE id = ${newest.id}
      RETURNING attempts
    `;
    if ((counted[0]?.attempts ?? 0) >= budget.maxAttempts) {
      throw new AuthError(LOCKED, 'auth.too_many_attempts', { retryAfterSeconds: lockedFor() });
    }
    return rejectInvalidProof(input.newPassword);
  }

  const users = await deps.sql<Array<{ id: string; password_hash: string; status: string; handle: string; email: string }>>`
    SELECT id, password_hash, status, handle, email FROM users WHERE id = ${flow.user_id}
  `;
  const user = users[0];
  if (!user || user.status !== 'active') return rejectInvalidProof(input.newPassword);

  try {
    assertPasswordShape(input.newPassword);
    assertPasswordNotIdentity(input.newPassword, user);
    assertPasswordNotBreached(input.newPassword);
  } catch (err) {
    if (err instanceof WeakPasswordError) throw new AuthError(err.message, err.code);
    throw err;
  }
  if (await verifyPassword(user.password_hash, input.newPassword)) {
    throw new AuthError('The new password must differ from the current one', 'auth.password_unchanged');
  }
  const nextHash = await hashPassword(input.newPassword);

  const { revokedIds, noticed } = await transaction(
    deps.sql,
    async (tx) => {
      const locked = await tx<Array<{ status: string }>>`
        SELECT status FROM users WHERE id = ${user.id} FOR UPDATE
      `;
      if (!locked[0] || locked[0].status !== 'active') {
        throw new AuthError(INVALID_PROOF, 'auth.reset_proof_invalid');
      }
      await assertNotSecurityLocked(tx, user.id);
      const proof = await tx<Array<{ id: string }>>`
        SELECT id FROM auth_flows
        WHERE id = ${flow.id} AND status = 'code_sent' AND consumed_at IS NULL AND expires_at > ${deps.now()}
        FOR UPDATE
      `;
      if (!proof[0]) throw new AuthError(INVALID_PROOF, 'auth.reset_proof_invalid');
      await tx`UPDATE users SET password_hash = ${nextHash}, password_set = true, updated_at = now() WHERE id = ${user.id}`;
      await recordPasswordRenewedByMail(tx, user.id);
      await tx`
        UPDATE auth_flows SET status = 'consumed', consumed_at = ${deps.now()}
        WHERE user_id = ${user.id} AND kind = 'password_reset' AND consumed_at IS NULL
      `;
      return recordPasswordChange(tx, { userId: user.id, signIns: { endAllBut: null }, now: deps.now() });
    },
    { isolation: 'read committed' },
  );
  if (noticed) await Promise.resolve(deps.afterCommit?.()).catch(() => undefined);

  return { userId: user.id, sessionsRevoked: revokedIds.length, noticeTo: noticed ? maskEmail(user.email) : null, changedAt: now };
}
