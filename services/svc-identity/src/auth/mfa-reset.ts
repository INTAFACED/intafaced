import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import type { PasswordResetMail } from './password-reset.js';
import { maskEmail } from '../ops/account-directory.js';
import { assertFactorsMayChange, factorsMayChange } from './factor-gate.js';
import { recordFactorChange } from './factor-changed-notice.js';
import { securityLockHolds } from './security-lock.js';

const MAX_CODE_TTL_SECONDS = 86_400;
const MAX_WAIT_SECONDS = 30 * 24 * 3600;

export type MfaResetErrorCode =
  | 'identity.mfa_reset_unconfigured'
  | 'identity.mfa_reset_not_enrolled'
  | 'identity.mfa_reset_no_proved_address'
  | 'auth.codes_unwired'
  | 'auth.code_invalid'
  | 'auth.code_expired'
  | 'auth.too_many_attempts'
  | 'vendor.email';

export class MfaResetError extends Error {
  constructor(
    readonly code: MfaResetErrorCode,
    readonly details?: { readonly retryAfterSeconds?: number },
  ) {
    super(code);
    this.name = 'MfaResetError';
  }
}

export function parseMfaResetWait(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^\d+$/.test(raw.trim())) throw new Error('IDENTITY_MFA_RESET_WAIT_SECONDS must be whole seconds');
  const n = Number(raw.trim());
  if (n > MAX_WAIT_SECONDS) throw new Error('IDENTITY_MFA_RESET_WAIT_SECONDS is above 30 days');
  return n;
}

export interface MfaResetDeps {
  readonly sql: Sql;
  readonly mail: PasswordResetMail | undefined;
  readonly waitSeconds: number | undefined;
  readonly codeTtlSeconds: number | undefined;
  readonly maxAttempts: number | undefined;
  readonly subjectKey: string | undefined;
  readonly now: () => Date;
  readonly log: { warn(obj: Record<string, unknown>, msg: string): void };
  readonly afterCommit?: (() => void | Promise<void>) | undefined;
}

export type MfaResetView =
  | { readonly state: 'code_sent'; readonly resetId: string; readonly email: string; readonly codeExpiresAt: string }
  | {
      readonly state: 'waiting';
      readonly resetId: string;
      readonly completesAt: string;
      readonly told: { readonly email: string; readonly also: string[]; readonly sms: 'vendor.sms' | null };
    };

type Budget = { wait: number; ttl: number; maxAttempts: number; key: string; mail: PasswordResetMail };

function intIn(value: number | undefined, min: number, max: number): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
}

function requireBudget(deps: MfaResetDeps): Budget {
  const wait = intIn(deps.waitSeconds, 0, MAX_WAIT_SECONDS);
  if (wait === undefined) throw new MfaResetError('identity.mfa_reset_unconfigured');
  const ttl = intIn(deps.codeTtlSeconds, 1, MAX_CODE_TTL_SECONDS);
  const maxAttempts = intIn(deps.maxAttempts, 1, 5);
  const key = deps.subjectKey && deps.subjectKey.length >= 32 ? deps.subjectKey : undefined;
  if (ttl === undefined || maxAttempts === undefined || key === undefined) {
    deps.log.warn(
      {
        missing: [ttl === undefined && 'code-ttl', maxAttempts === undefined && 'attempts', key === undefined && 'subject-key'].filter(
          Boolean,
        ),
      },
      'identity.mfa_reset_codes_unwired',
    );
    throw new MfaResetError('auth.codes_unwired');
  }
  if (!deps.mail) throw new MfaResetError('vendor.email');
  return { wait, ttl, maxAttempts, key, mail: deps.mail };
}

export function mfaResetConfigured(deps: MfaResetDeps): boolean {
  return intIn(deps.waitSeconds, 0, MAX_WAIT_SECONDS) !== undefined;
}

function codeHash(key: string, resetId: string, code: string): string {
  return createHmac('sha256', key).update(`mfa-reset:${resetId}:${code}`).digest('hex');
}

type UserRow = {
  email: string | null;
  email_verified_at: Date | null;
  phone: string | null;
  phone_verified_at: Date | null;
  totp_secret: string | null;
  status: string;
};

async function lockUser(tx: Queryable, userId: string): Promise<UserRow | undefined> {
  const [user] = await tx<UserRow[]>`
    SELECT email, email_verified_at, phone, phone_verified_at, totp_secret, status FROM users WHERE id = ${userId} FOR UPDATE`;
  return user;
}

export async function queueMail(
  tx: Queryable,
  input: {
    userId: string;
    key: string;
    purpose: string;
    recipient: string;
    code: string | null;
    detail?: string;
    expiresAt: Date;
    now: Date;
  },
): Promise<void> {
  await tx`
    INSERT INTO mail_outbox (flow_id, user_id, dedupe_key, body_hash, purpose, recipient, code, detail, expires_at, status, created_at)
    VALUES (
      NULL, ${input.userId}, ${input.key}, ${createHash('sha256').update(input.key).digest('hex')}, ${input.purpose},
      ${input.recipient}, ${input.code}, ${input.detail ?? null}, ${input.expiresAt}, 'pending', ${input.now}
    )
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`;
}

type ResetRow = {
  id: string;
  state: string;
  code_hash: string | null;
  code_expires_at: Date;
  attempts: number;
  completes_at: Date | null;
  expired: boolean;
};

export type OtherContacts = { emails: Array<{ id: string; target: string }>; phone: boolean };

export async function otherContacts(tx: Queryable, userId: string, own: string | null): Promise<OtherContacts> {
  const rows = await tx<Array<{ id: string; channel: string; target: string }>>`
    SELECT id, channel, target::text AS target FROM receive_contacts
    WHERE user_id = ${userId} AND verified_at IS NOT NULL
    ORDER BY verified_at, id`;
  const ownAddress = (own ?? '').toLowerCase();
  return {
    emails: rows.filter((r) => r.channel === 'email' && r.target.toLowerCase() !== ownAddress),
    phone: rows.some((r) => r.channel === 'phone'),
  };
}

function waitingView(row: { id: string; completes_at: Date | null }, user: UserRow, others: OtherContacts): MfaResetView {
  return {
    state: 'waiting',
    resetId: row.id,
    completesAt: new Date(row.completes_at!).toISOString(),
    told: {
      email: maskEmail(user.email ?? ''),
      also: others.emails.map((c) => maskEmail(c.target)),
      sms: (user.phone && user.phone_verified_at) || others.phone ? 'vendor.sms' : null,
    },
  };
}

async function settle<T>(deps: MfaResetDeps, work: Promise<T>): Promise<T> {
  const out = await work;
  await deps.afterCommit?.();
  return out;
}

export async function startMfaReset(deps: MfaResetDeps, userId: string): Promise<MfaResetView> {
  const budget = requireBudget(deps);
  return settle(
    deps,
    transaction(deps.sql, async (tx) => {
      const user = await lockUser(tx, userId);
      if (!user?.totp_secret) throw new MfaResetError('identity.mfa_reset_not_enrolled');
      await assertFactorsMayChange(tx, userId);
      if (!user.email || !user.email_verified_at) throw new MfaResetError('identity.mfa_reset_no_proved_address');
      const [open] = await tx<ResetRow[]>`
        SELECT id, state, code_hash, code_expires_at, attempts, completes_at, false AS expired
        FROM mfa_resets WHERE user_id = ${userId} AND state IN ('code_sent', 'waiting')`;
      if (open?.state === 'waiting') return waitingView(open, user, await otherContacts(tx, userId, user.email));
      const now = deps.now();
      const [recent] = await tx<Array<{ n: number; oldest: Date | null }>>`
        SELECT count(*)::int AS n, min(created_at) AS oldest FROM mfa_resets
        WHERE user_id = ${userId} AND created_at > ${new Date(now.getTime() - budget.ttl * 1000)}`;
      if (recent && recent.n >= budget.maxAttempts && recent.oldest) {
        const retryAfterSeconds = Math.max(1, Math.ceil((new Date(recent.oldest).getTime() + budget.ttl * 1000 - now.getTime()) / 1000));
        throw new MfaResetError('auth.too_many_attempts', { retryAfterSeconds });
      }
      if (open) await tx`UPDATE mfa_resets SET state = 'expired', code_hash = NULL, updated_at = ${now} WHERE id = ${open.id}`;
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const codeExpiresAt = new Date(now.getTime() + budget.ttl * 1000);
      const [row] = await tx<Array<{ id: string }>>`
        INSERT INTO mfa_resets (user_id, state, factor_enrolled_at, code_expires_at, created_at, updated_at)
        VALUES (
          ${userId}, 'code_sent', (SELECT totp_enrolled_at FROM users WHERE id = ${userId}), ${codeExpiresAt}, ${now}, ${now}
        ) RETURNING id`;
      const resetId = row!.id;
      await tx`UPDATE mfa_resets SET code_hash = ${codeHash(budget.key, resetId, code)} WHERE id = ${resetId}`;
      await queueMail(tx, {
        userId,
        key: `mfa-reset-code:${resetId}`,
        purpose: 'mfa-reset-code',
        recipient: user.email,
        code,
        expiresAt: codeExpiresAt,
        now,
      });
      return { state: 'code_sent' as const, resetId, email: maskEmail(user.email), codeExpiresAt: codeExpiresAt.toISOString() };
    }),
  );
}

async function tellItWaits(
  tx: Queryable,
  to: {
    readonly resetId: string;
    readonly userId: string;
    readonly email: string;
    readonly others: OtherContacts;
    readonly until: Date;
    readonly now: Date;
  },
): Promise<void> {
  const key = `mfa-reset-started:${to.resetId}`;
  const everywhere = [{ key, recipient: to.email }].concat(to.others.emails.map((c) => ({ key: `${key}:${c.id}`, recipient: c.target })));
  for (const one of everywhere)
    await queueMail(tx, { userId: to.userId, ...one, purpose: 'mfa-reset-started', code: null, expiresAt: to.until, now: to.now });
}

/**
 * Support's way: after the wait everything goes that somebody could sign in with, apart from the password and the mailbox. Whoever can't use any of it
 * gets in then. It takes the place of a reset by mail that is under way, and says when.
 */
export async function waitToClearSecondSteps(
  tx: Queryable,
  { userId, waitSeconds, now }: { readonly userId: string; readonly waitSeconds: number; readonly now: Date },
): Promise<Date> {
  const user = await lockUser(tx, userId);
  await tx`UPDATE mfa_resets SET state = 'cancelled', code_hash = NULL, cancelled_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE user_id = ${userId} AND state IN ('code_sent', 'waiting')`;
  const [row] = await tx<Array<{ id: string; completes_at: Date }>>`
    INSERT INTO mfa_resets (user_id, state, by_support, code_expires_at, wait_seconds, waiting_since, completes_at)
    SELECT ${userId}, 'waiting', true, t.at, ${waitSeconds}, t.at, t.at + make_interval(secs => ${waitSeconds})
    FROM (SELECT clock_timestamp() AS at) t
    RETURNING id, completes_at`;
  if (!row) throw new Error('identity.mfa_resets took the row but holds none');
  const { id, completes_at: until } = row;
  if (user?.email && user.email_verified_at)
    await tellItWaits(tx, { resetId: id, userId, email: user.email, others: await otherContacts(tx, userId, user.email), until, now });
  return until;
}

export async function confirmMfaReset(deps: MfaResetDeps, input: { resetId: string; code: string }): Promise<MfaResetView> {
  const budget = requireBudget(deps);
  const outcome = await transaction(deps.sql, async (tx) => {
    const [owner] = await tx<Array<{ user_id: string }>>`SELECT user_id FROM mfa_resets WHERE id = ${input.resetId}`;
    if (!owner) return { refuse: 'auth.code_invalid' as const };
    const user = await lockUser(tx, owner.user_id);
    if (!user) return { refuse: 'auth.code_invalid' as const };
    const [row] = await tx<Array<ResetRow & { user_id: string }>>`
      SELECT id, user_id, state, code_hash, code_expires_at, attempts, completes_at, code_expires_at <= clock_timestamp() AS expired
      FROM mfa_resets WHERE id = ${input.resetId} FOR UPDATE`;
    if (!row) return { refuse: 'auth.code_invalid' as const };
    if (row.state === 'locked') return { refuse: 'auth.too_many_attempts' as const };
    if (row.state !== 'code_sent' && row.state !== 'waiting') return { refuse: 'auth.code_expired' as const };
    if (row.state === 'waiting') return { view: waitingView(row, user, await otherContacts(tx, row.user_id, user.email)) };
    if (row.expired) {
      await tx`UPDATE mfa_resets SET state = 'expired', code_hash = NULL, updated_at = now() WHERE id = ${row.id}`;
      return { refuse: 'auth.code_expired' as const };
    }
    const given = Buffer.from(codeHash(budget.key, row.id, input.code.replace(/\D/g, '')), 'hex');
    const stored = Buffer.from(row.code_hash ?? '', 'hex');
    if (stored.length !== given.length || !timingSafeEqual(stored, given)) {
      const attempts = row.attempts + 1;
      const lock = attempts >= budget.maxAttempts;
      await tx`UPDATE mfa_resets SET attempts = ${attempts}, state = ${lock ? 'locked' : 'code_sent'},
        code_hash = ${lock ? null : row.code_hash}, updated_at = now() WHERE id = ${row.id}`;
      return { refuse: lock ? ('auth.too_many_attempts' as const) : ('auth.code_invalid' as const) };
    }
    const [tied] = await tx<Array<{ same: boolean }>>`
      SELECT r.factor_enrolled_at IS NOT DISTINCT FROM u.totp_enrolled_at AS same
      FROM mfa_resets r JOIN users u ON u.id = r.user_id WHERE r.id = ${row.id}`;
    if (!user.totp_secret || !tied?.same || user.status !== 'active' || !user.email || !user.email_verified_at) {
      await tx`UPDATE mfa_resets SET state = 'expired', code_hash = NULL, updated_at = now() WHERE id = ${row.id}`;
      return { refuse: 'auth.code_expired' as const };
    }
    await assertFactorsMayChange(tx, row.user_id);
    const [waiting] = await tx<Array<{ id: string; completes_at: Date }>>`
      UPDATE mfa_resets SET state = 'waiting', code_hash = NULL, wait_seconds = ${budget.wait},
        waiting_since = clock_timestamp(), completes_at = clock_timestamp() + make_interval(secs => ${budget.wait}),
        updated_at = clock_timestamp()
      WHERE id = ${row.id} AND state = 'code_sent'
      RETURNING id, completes_at`;
    const others = await otherContacts(tx, row.user_id, user.email);
    await tellItWaits(tx, {
      resetId: row.id,
      userId: row.user_id,
      email: user.email,
      others,
      until: waiting!.completes_at,
      now: deps.now(),
    });
    return { view: waitingView(waiting!, user, others) };
  });
  await deps.afterCommit?.();
  if ('refuse' in outcome) throw new MfaResetError(outcome.refuse!);
  return outcome.view;
}

export async function mfaResetStatus(
  sql: Sql,
  userId: string,
): Promise<{ resetId: string; waitingSince: string; completesAt: string } | null> {
  const [row] = await sql<Array<{ id: string; waiting_since: Date; completes_at: Date }>>`
    SELECT r.id, r.waiting_since, r.completes_at FROM mfa_resets r JOIN users u ON u.id = r.user_id
    WHERE r.user_id = ${userId} AND r.state = 'waiting'
      AND (r.by_support OR (u.totp_secret IS NOT NULL AND u.totp_enrolled_at IS NOT DISTINCT FROM r.factor_enrolled_at))`;
  if (!row) return null;
  return {
    resetId: row.id,
    waitingSince: new Date(row.waiting_since).toISOString(),
    completesAt: new Date(row.completes_at).toISOString(),
  };
}

export async function cancelMfaReset(
  deps: MfaResetDeps,
  input: { userId: string; sessionId: string | null },
): Promise<{ cancelled: boolean }> {
  const out = await transaction(deps.sql, async (tx) => {
    const user = await lockUser(tx, input.userId);
    const rows = await tx<Array<{ id: string; was: string }>>`
      UPDATE mfa_resets AS r SET state = 'cancelled', code_hash = NULL, cancelled_at = clock_timestamp(),
        cancelled_by_session = ${input.sessionId}, updated_at = clock_timestamp()
      FROM (SELECT id, state AS was FROM mfa_resets WHERE user_id = ${input.userId} AND state IN ('code_sent', 'waiting') FOR UPDATE) AS o
      WHERE r.id = o.id
      RETURNING r.id, o.was`;
    const stopped = rows.find((r) => r.was === 'waiting');
    if (stopped && user?.email && user.email_verified_at) {
      const now = deps.now();
      await queueMail(tx, {
        userId: input.userId,
        key: `mfa-reset-cancelled:${stopped.id}`,
        purpose: 'mfa-reset-cancelled',
        recipient: user.email,
        code: null,
        expiresAt: now,
        now,
      });
    }
    return { cancelled: rows.length > 0 };
  });
  await deps.afterCommit?.();
  return out;
}

export async function stopMfaResetByProof(deps: MfaResetDeps, userId: string): Promise<boolean> {
  const [open] = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM mfa_resets WHERE user_id = ${userId} AND state IN ('code_sent', 'waiting')`;
  if (!open) return false;
  return (await cancelMfaReset(deps, { userId, sessionId: null })).cancelled;
}

async function tellItIsDone(
  tx: Queryable,
  user: UserRow,
  { resetId, userId, now }: { readonly resetId: string; readonly userId: string; readonly now: Date },
): Promise<void> {
  if (!user.email || !user.email_verified_at) return;
  await queueMail(tx, {
    userId,
    key: `mfa-reset-completed:${resetId}`,
    purpose: 'mfa-reset-completed',
    recipient: user.email,
    code: null,
    expiresAt: now,
    now,
  });
}

export async function completeDueMfaReset(deps: MfaResetDeps, userId: string): Promise<boolean> {
  const [due] = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM mfa_resets
    WHERE user_id = ${userId} AND state = 'waiting' AND NOT by_support AND completes_at <= clock_timestamp()`;
  if (!due) return false;
  const done = await transaction(deps.sql, async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.status !== 'active') return false;
    if (!(await factorsMayChange(tx, userId))) return false;
    const [row] = await tx<Array<{ id: string; same_factor: boolean }>>`
      SELECT r.id, r.factor_enrolled_at IS NOT DISTINCT FROM u.totp_enrolled_at AS same_factor
      FROM mfa_resets r JOIN users u ON u.id = r.user_id
      WHERE r.user_id = ${userId} AND r.state = 'waiting' AND NOT r.by_support AND r.completes_at <= clock_timestamp() FOR UPDATE OF r`;
    if (!row) return false;
    if (!user.totp_secret || !row.same_factor) {
      await tx`UPDATE mfa_resets SET state = 'expired', updated_at = clock_timestamp() WHERE id = ${row.id}`;
      return false;
    }
    await tx`UPDATE mfa_resets SET state = 'completed', completed_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE id = ${row.id}`;
    await tx`UPDATE users SET totp_secret = NULL, totp_label = NULL, totp_enrolled_at = NULL, totp_last_step = NULL,
      recovery_code_hashes = '[]'::jsonb, updated_at = now() WHERE id = ${userId}`;
    await recordFactorChange(tx, { userId, change: 'totp_removed', signIns: { endAllBut: null }, now: deps.now(), mail: false });
    await tellItIsDone(tx, user, { resetId: row.id, userId, now: deps.now() });
    return true;
  });
  if (done) await deps.afterCommit?.();
  return done;
}

/** Only somebody who still has one of them can use it, and then nothing has to go. A reset by mail is another question: it takes the authenticator alone. */
export async function stopSupportResetByProof(deps: MfaResetDeps, userId: string): Promise<boolean> {
  const [open] = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM mfa_resets WHERE user_id = ${userId} AND state = 'waiting' AND by_support`;
  if (!open) return false;
  return (await cancelMfaReset(deps, { userId, sessionId: null })).cancelled;
}

/**
 * Asked at every sign-in that shows no second step. A freeze that came after the link was used holds it. One from before doesn't: its owner asked support for a
 * way back in, and can only lift it once they are in.
 */
export async function completeDueSupportReset(deps: MfaResetDeps, userId: string): Promise<boolean> {
  const [due] = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM mfa_resets WHERE user_id = ${userId} AND state = 'waiting' AND by_support AND completes_at <= clock_timestamp()`;
  if (!due) return false;
  const done = await transaction(deps.sql, async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.status !== 'active' || (await securityLockHolds(tx, userId))) return false;
    const [row] = await tx<Array<{ id: string }>>`
      SELECT r.id FROM mfa_resets r
      WHERE r.user_id = ${userId} AND r.state = 'waiting' AND r.by_support AND r.completes_at <= clock_timestamp()
        AND NOT EXISTS (
          SELECT 1 FROM account_self_freezes f WHERE f.user_id = r.user_id AND f.state = 'frozen' AND f.since >= r.waiting_since)
      FOR UPDATE OF r`;
    if (!row) return false;
    // The change is dated by this service and the wait by the database, and the two clocks may differ a little.
    const [added] = await tx`
      SELECT 1 FROM security_factor_events e JOIN mfa_resets r ON r.user_id = e.user_id
      WHERE r.id = ${row.id} AND e.changed_at >= r.waiting_since - interval '1 second'
        AND e.change IN ('totp_added', 'totp_replaced', 'passkey_added', 'signin_method_added')`;
    if (added) {
      // They got in without it, and what they set up since is theirs.
      await tx`UPDATE mfa_resets SET state = 'expired', updated_at = clock_timestamp() WHERE id = ${row.id}`;
      return false;
    }
    const [held] = await tx<Array<{ passkeys: boolean }>>`
      SELECT jsonb_typeof(webauthn_creds) = 'array' AND webauthn_creds <> '[]'::jsonb AS passkeys FROM users WHERE id = ${userId}`;
    await tx`UPDATE mfa_resets SET state = 'completed', completed_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE id = ${row.id}`;
    await tx`UPDATE users SET totp_secret = NULL, totp_label = NULL, totp_enrolled_at = NULL, totp_last_step = NULL,
      recovery_code_hashes = '[]'::jsonb, webauthn_creds = '[]'::jsonb, passkey_second_step = false, updated_at = now() WHERE id = ${userId}`;
    const gone = [
      await tx`DELETE FROM wallet_identities WHERE user_id = ${userId}`,
      await tx`DELETE FROM social_identities WHERE user_id = ${userId}`,
      await tx`DELETE FROM signin_phones WHERE user_id = ${userId}`,
    ];
    const changes = [
      user.totp_secret !== null && 'totp_removed',
      held?.passkeys === true && 'passkey_removed',
      gone.some(({ count }) => count > 0) && 'signin_method_removed',
    ] as const;
    for (const change of changes)
      if (change) await recordFactorChange(tx, { userId, change, signIns: { endAllBut: null }, now: deps.now(), mail: false });
    await tellItIsDone(tx, user, { resetId: row.id, userId, now: deps.now() });
    return true;
  });
  if (done) await deps.afterCommit?.();
  return done;
}
