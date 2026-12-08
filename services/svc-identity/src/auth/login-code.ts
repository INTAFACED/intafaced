import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { flowSubjectHash, type PasswordResetMail } from './password-reset.js';
import { signUpTicketHash, type SignUpTicket } from './sign-up.js';
import { checkMailSourceCap, lockMailSource, mailSourceHash, publishedSourceRateMax, recordMailSourceAttempt } from './mail-source-cap.js';

/**
 * The one email door (I-signin-sessions-18, -19, with the code rules of I-signin-sessions-20): a one-time code by email
 * signs an account in, or proves a new address before its account is made (J-identity-01 #4 and #5).
 *
 * `request` takes the email or handle the person typed and always answers `{ accepted, flowId, resendAfterSeconds }`.
 * An active account gets a six-digit code at its own address, and so does an email address no account has. An unknown
 * handle, or a frozen or closed account, gets a `suppressed` flow whose code hash is of a value nobody holds. Either way
 * the same statements run (FLW-3), so the answer says nothing about whether the account exists: only the code, read in
 * the mailbox, does. A new address's right code makes no account; it opens a sign-up (`openSignUp`, sign-up.ts).
 *
 * `check` compares a code under the flow's row lock: a wrong one counts, and the owner's count locks the flow until it
 * expires. A right one is not spent here: the caller checks the second factor first (a code never signs in an account
 * that has one without it), then `consume` spends the code with a compare-and-swap, so only one session ever comes from
 * it. Resend voids the old code. Blank owner numbers refuse every caller the same way (`auth.codes_unwired`).
 */

/** One day. Longer than that is not a sign-in code. */
const MAX_TTL_SECONDS = 86_400;
/** How long a proved new address may take over the details: an hour, then it proves itself again. */
const MAX_SIGN_UP_SECONDS = 3_600;

export type LoginCodeErrorCode =
  | 'auth.codes_unwired'
  | 'auth.code_invalid'
  | 'auth.code_expired'
  | 'auth.too_many_attempts'
  | 'identity.resend_too_soon'
  | 'vendor.email'
  | 'vendor.sms';

export class LoginCodeError extends Error {
  constructor(
    message: string,
    readonly code: LoginCodeErrorCode,
    /** `retryAfterSeconds` on `auth.too_many_attempts` and `identity.resend_too_soon`. */
    readonly details?: { readonly retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = 'LoginCodeError';
  }
}

export interface LoginCodePolicy {
  readonly codeTtlSeconds?: number | undefined;
  /** Wrong codes allowed per flow. The ceiling is 5. */
  readonly maxAttempts?: number | undefined;
  /** Seconds before another code may be sent for the same flow. */
  readonly resendSeconds?: number | undefined;
  /** Codes per identifier inside the window, first sends and resends together. */
  readonly requestMax?: number | undefined;
  readonly requestWindowSeconds?: number | undefined;
  /** Codes per caller IP inside the window, first sends and resends together. Blank refuses (`auth.codes_unwired`). */
  readonly sourceRequestMax?: number | undefined;
}

export interface LoginCodeDeps extends LoginCodePolicy {
  readonly sql: Sql;
  readonly mail: PasswordResetMail | undefined;
  /** HMAC key for the identifier and the code hash. Same key as the recovery flows. */
  readonly subjectKey: string | undefined;
  readonly now: () => Date;
  readonly log: { warn(obj: Record<string, unknown>, msg: string): void };
  readonly afterCommit?: (() => void | Promise<void>) | undefined;
}

/**
 * Whether registration lets this new address make an account: open, or closed with the address on the invited list. An
 * address it refuses is mailed nothing, with the same answer and rows as any other, so a closed beta mails no stranger.
 */
export type NewAddressMayJoin = (address: string) => boolean;

export interface LoginCodeAccepted {
  readonly accepted: true;
  readonly flowId: string;
  readonly resendAfterSeconds: number;
}

type Budget = {
  readonly ttlSeconds: number;
  readonly maxAttempts: number;
  readonly resendSeconds: number;
  readonly requestMax: number;
  readonly requestWindowSeconds: number;
  readonly sourceRequestMax: number;
  readonly subjectKey: string;
};

function intIn(value: number | undefined, min: number, max: number): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
}

/** Every owner number, the key and a mail transport, or one refusal. Which one is missing goes to the log only. */
function requireBudget(deps: LoginCodeDeps): Budget {
  const ttlSeconds = intIn(deps.codeTtlSeconds, 1, MAX_TTL_SECONDS);
  const maxAttempts = intIn(deps.maxAttempts, 1, 5);
  const resendSeconds = intIn(deps.resendSeconds, 1, MAX_TTL_SECONDS);
  const requestMax = intIn(deps.requestMax, 1, 1_000);
  const requestWindowSeconds = intIn(deps.requestWindowSeconds, 1, MAX_TTL_SECONDS);
  const sourceRequestMax = publishedSourceRateMax(deps.sourceRequestMax);
  const subjectKey = deps.subjectKey && deps.subjectKey.length >= 32 ? deps.subjectKey : undefined;
  const missing = [
    ttlSeconds === undefined && 'code-ttl',
    maxAttempts === undefined && 'attempts',
    resendSeconds === undefined && 'resend',
    requestMax === undefined && 'request-max',
    requestWindowSeconds === undefined && 'request-window',
    sourceRequestMax === undefined && 'source-request-max',
    subjectKey === undefined && 'subject-key',
  ].filter(Boolean);
  if (
    missing.length > 0 ||
    ttlSeconds === undefined ||
    maxAttempts === undefined ||
    resendSeconds === undefined ||
    requestMax === undefined ||
    requestWindowSeconds === undefined ||
    sourceRequestMax === undefined ||
    subjectKey === undefined
  ) {
    deps.log.warn({ missing }, 'auth.login_codes_unwired');
    throw new LoginCodeError('Sign-in by code is not available: its settings are not published.', 'auth.codes_unwired');
  }
  if (!deps.mail)
    throw new LoginCodeError('Email delivery is switched off in this build, so a sign-in code cannot be sent.', 'vendor.email');
  return {
    ttlSeconds,
    maxAttempts,
    resendSeconds,
    requestMax,
    requestWindowSeconds,
    sourceRequestMax,
    subjectKey,
  };
}

function codeHash(subjectKey: string, flowId: string, code: string): string {
  return createHmac('sha256', subjectKey).update(`login:${flowId}:${code}`).digest('hex');
}

function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function secondsUntil(at: Date, now: Date): number {
  return Math.max(1, Math.ceil((at.getTime() - now.getTime()) / 1000));
}

const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+$/.test(value);
const looksLikePhone = (value: string) => /^\+?[\d\s().-]{7,}$/.test(value) && /\d{6,}/.test(value.replace(/\D/g, ''));

type Account = { id: string; email: string };
/** Whose mailbox the flow's code goes to: an account's, a new address's, or nobody's. */
type Mailbox = { readonly purpose: 'login-code' | 'signup-code'; readonly recipient: string };

/** An email address no account of any state has: its code proves it, and a sign-up follows. */
async function isNewAddress(sql: Queryable, identifier: string): Promise<boolean> {
  const rows = await sql<Array<{ id: string }>>`SELECT id FROM users WHERE lower(email) = lower(${identifier}) LIMIT 1`;
  return !rows[0] && looksLikeEmail(identifier);
}

/**
 * The active account this name signs in, or undefined. A frozen or closed account gets no code (FLW-4), and neither does
 * one whose owner turned sign-in by mailed code off (I-account-lifecycle-07); the answer reads the same.
 */
async function activeAccount(sql: Sql, identifier: string): Promise<Account | undefined> {
  const rows = await sql<Array<{ id: string; email: string; status: string; email_code_signin: boolean }>>`
    SELECT id, email, status, email_code_signin FROM users WHERE handle = ${identifier} OR email = ${identifier}
  `;
  const user = rows.length === 1 ? rows[0] : undefined;
  return user && user.status === 'active' && user.email_code_signin ? { id: user.id, email: user.email } : undefined;
}

/**
 * One mail job for the flow: the code to its mailbox, or a job that is never sent. Its time is the service clock's,
 * because the resend interval and the per-name cap are counted from it.
 */
async function queueMail(
  tx: Queryable,
  deps: LoginCodeDeps,
  flow: { id: string; identifier: string; mailbox: Mailbox | undefined; code: string; expiresAt: Date },
): Promise<void> {
  await tx`
    INSERT INTO mail_outbox (flow_id, purpose, recipient, code, handle, expires_at, status, created_at)
    VALUES (
      ${flow.id}, ${flow.mailbox?.purpose ?? 'login-code'}, ${flow.mailbox?.recipient ?? flow.identifier},
      ${flow.mailbox ? flow.code : null}, NULL, ${flow.expiresAt}, ${flow.mailbox ? 'pending' : 'suppressed'}, ${deps.now()}
    )
  `;
}

/**
 * Codes sent inside the window for this typed name, or for the account it names by any of its names, and when the
 * oldest of them was sent. Counting by account too means asking by handle and by email does not double the guesses an
 * account can be tried with. The same statement runs for an unknown name (its account is null).
 */
async function recentSends(
  tx: Queryable,
  subjectHash: string,
  userId: string | null,
  since: Date,
): Promise<{ n: number; oldest: Date | null }> {
  // Both locks are taken for every name, so the cap cannot be raced from two names of one account.
  await tx`SELECT pg_advisory_xact_lock(hashtext(${subjectHash}))`;
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`login-code:${userId ?? subjectHash}`}))`;
  const rows = await tx<Array<{ n: number; oldest: Date | null }>>`
    SELECT count(*)::int AS n, min(m.created_at) AS oldest FROM mail_outbox m JOIN auth_flows f ON f.id = m.flow_id
    WHERE (f.subject_hash = ${subjectHash} OR f.user_id = ${userId}) AND f.kind = 'login_code' AND m.created_at > ${since}
  `;
  return { n: rows[0]?.n ?? 0, oldest: rows[0]?.oldest ? new Date(rows[0].oldest) : null };
}

function overCap(budget: Budget, oldest: Date | null, now: Date): LoginCodeError {
  return new LoginCodeError('Too many codes for this name. Try again later.', 'auth.too_many_attempts', {
    retryAfterSeconds: secondsUntil(new Date((oldest ?? now).getTime() + budget.requestWindowSeconds * 1000), now),
  });
}

function overSourceCap(retryAfterSeconds: number): LoginCodeError {
  return new LoginCodeError('Too many code requests from this connection. Try again later.', 'auth.too_many_attempts', {
    retryAfterSeconds,
  });
}

/** Step 1. One flow and one mail job for any name under the cap; the same answer for every name. */
export async function requestLoginCode(
  deps: LoginCodeDeps,
  input: { identifier: string; sourceIp?: string | undefined; mayJoin: NewAddressMayJoin },
): Promise<LoginCodeAccepted> {
  const identifier = input.identifier.trim();
  // A phone number needs a text-message provider. Refused for every number alike, before any lookup.
  if (!looksLikeEmail(identifier) && looksLikePhone(identifier)) {
    throw new LoginCodeError(
      'Codes by text message need a provider that is not connected in this build. Use your email or handle.',
      'vendor.sms',
    );
  }
  const budget = requireBudget(deps);
  const now = deps.now();
  const subjectHash = flowSubjectHash(budget.subjectKey, identifier);
  const sourceHash = mailSourceHash(budget.subjectKey, input.sourceIp);
  const account = await activeAccount(deps.sql, identifier);
  const isNew = await isNewAddress(deps.sql, identifier);
  const mailbox: Mailbox | undefined = account
    ? { purpose: 'login-code', recipient: account.email }
    : isNew && input.mayJoin(identifier)
      ? { purpose: 'signup-code', recipient: identifier }
      : undefined;
  const code = newCode();
  const expiresAt = new Date(now.getTime() + budget.ttlSeconds * 1000);
  const since = new Date(now.getTime() - budget.requestWindowSeconds * 1000);

  const flowId = await transaction(
    deps.sql,
    async (tx) => {
      await lockMailSource(tx, 'login_code', sourceHash);
      const recent = await recentSends(tx, subjectHash, account?.id ?? null, since);
      if (recent.n >= budget.requestMax) throw overCap(budget, recent.oldest, now);
      const sourceCap = await checkMailSourceCap(tx, {
        door: 'login_code',
        sourceHash,
        max: budget.sourceRequestMax,
        windowSeconds: budget.requestWindowSeconds,
        now,
      });
      if (!sourceCap.allowed) throw overSourceCap(sourceCap.retryAfterSeconds);
      const flow = await tx<Array<{ id: string }>>`
        INSERT INTO auth_flows (kind, subject_hash, user_id, code_hash, status, expires_at, created_at)
        VALUES ('login_code', ${subjectHash}, ${account?.id ?? null}, ${'0'.repeat(64)}, ${mailbox ? 'code_sent' : 'suppressed'}, ${expiresAt}, ${now})
        RETURNING id
      `;
      const id = flow[0]!.id;
      // A flow with no mailbox hashes a code nobody holds, so no guess can finish it.
      await tx`
        UPDATE auth_flows SET code_hash = ${codeHash(budget.subjectKey, id, mailbox ? code : randomBytes(16).toString('hex'))}
        WHERE id = ${id}
      `;
      await queueMail(tx, deps, { id, identifier, mailbox, code, expiresAt });
      await recordMailSourceAttempt(tx, { door: 'login_code', sourceHash, windowSeconds: budget.requestWindowSeconds, now });
      return id;
    },
    { isolation: 'read committed' },
  );
  // The relay is started for every name, mailed or not, so the response path does the same work (FLW-3).
  await deps.afterCommit?.();
  // A sign-up code waits twice as long before a new one, so a new address is not mailed twice in a row.
  return { accepted: true, flowId, resendAfterSeconds: mailbox?.purpose === 'signup-code' ? budget.resendSeconds * 2 : budget.resendSeconds };
}

type OpenFlow = {
  id: string;
  created_at: Date;
  subject_hash: string;
  user_id: string | null;
  code_hash: string;
  status: string;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
};

async function lockFlow(tx: Queryable, flowId: string): Promise<OpenFlow | undefined> {
  if (!/^[0-9a-f-]{36}$/i.test(flowId)) return undefined;
  const rows = await tx<OpenFlow[]>`
    SELECT id, created_at, subject_hash, user_id, code_hash, status, attempts, expires_at, consumed_at
    FROM auth_flows WHERE id = ${flowId} AND kind = 'login_code'
    FOR UPDATE
  `;
  return rows[0];
}

const EXPIRED = 'This code has run out. Ask for a new one.';
const INVALID = 'That code is not valid. Check the newest email, or ask for a new code.';
const tooMany = (flow: OpenFlow, now: Date) =>
  new LoginCodeError('Too many wrong codes. Try again later.', 'auth.too_many_attempts', {
    retryAfterSeconds: secondsUntil(new Date(flow.expires_at), now),
  });

/** Step 1b. A new code for the same flow once the resend interval has passed; the old code stops working. */
export async function resendLoginCode(
  deps: LoginCodeDeps,
  input: { flowId: string; sourceIp?: string | undefined; mayJoin: NewAddressMayJoin },
): Promise<LoginCodeAccepted> {
  const budget = requireBudget(deps);
  const now = deps.now();
  const since = new Date(now.getTime() - budget.requestWindowSeconds * 1000);
  const sourceHash = mailSourceHash(budget.subjectKey, input.sourceIp);
  const code = newCode();
  await transaction(
    deps.sql,
    async (tx) => {
      // Locked, so two resends at once cannot both pass the interval.
      const flow = await lockFlow(tx, input.flowId);
      if (!flow || flow.consumed_at || flow.status === 'consumed' || new Date(flow.expires_at) <= now) {
        throw new LoginCodeError(EXPIRED, 'auth.code_expired');
      }
      if (flow.status === 'locked') throw tooMany(flow, now);
      const last = await tx<Array<{ at: Date | null }>>`SELECT max(created_at) AS at FROM mail_outbox WHERE flow_id = ${flow.id}`;
      const due = new Date(new Date(last[0]?.at ?? flow.created_at).getTime() + budget.resendSeconds * 1000);
      if (due > now) {
        throw new LoginCodeError('A code was sent a moment ago.', 'identity.resend_too_soon', {
          retryAfterSeconds: secondsUntil(due, now),
        });
      }
      await lockMailSource(tx, 'login_code', sourceHash);
      const recent = await recentSends(tx, flow.subject_hash, flow.user_id, since);
      if (recent.n >= budget.requestMax) throw overCap(budget, recent.oldest, now);
      const sourceCap = await checkMailSourceCap(tx, {
        door: 'login_code',
        sourceHash,
        max: budget.sourceRequestMax,
        windowSeconds: budget.requestWindowSeconds,
        now,
      });
      if (!sourceCap.allowed) throw overSourceCap(sourceCap.retryAfterSeconds);
      const account = flow.user_id
        ? (
            await tx<
              Array<{ id: string; email: string }>
            >`SELECT id, email FROM users WHERE id = ${flow.user_id} AND status = 'active' AND email_code_signin`
          )[0]
        : undefined;
      // A resend never keeps a flow alive past one day from its start.
      const expiresAt = new Date(
        Math.min(now.getTime() + budget.ttlSeconds * 1000, new Date(flow.created_at).getTime() + MAX_TTL_SECONDS * 1000),
      );
      const prior = await tx<
        Array<{ recipient: string }>
      >`SELECT recipient FROM mail_outbox WHERE flow_id = ${flow.id} ORDER BY created_at LIMIT 1`;
      const identifier = prior[0]?.recipient ?? '';
      // An address that got an account meanwhile is no longer new, so its sign-up code is not sent again.
      const isNew = await isNewAddress(tx, identifier);
      const mailbox: Mailbox | undefined =
        flow.status !== 'code_sent'
          ? undefined
          : account
            ? { purpose: 'login-code', recipient: account.email }
            : flow.user_id === null && isNew && input.mayJoin(identifier)
              ? { purpose: 'signup-code', recipient: identifier }
              : undefined;
      await tx`
        UPDATE auth_flows
        SET code_hash = ${codeHash(budget.subjectKey, flow.id, mailbox ? code : randomBytes(16).toString('hex'))}, expires_at = ${expiresAt}
        WHERE id = ${flow.id}
      `;
      await queueMail(tx, deps, { id: flow.id, identifier, mailbox, code, expiresAt });
      await recordMailSourceAttempt(tx, { door: 'login_code', sourceHash, windowSeconds: budget.requestWindowSeconds, now });
    },
    { isolation: 'read committed' },
  );
  // As on the first send, the relay is started whether or not this name is mailed.
  await deps.afterCommit?.();
  return { accepted: true, flowId: input.flowId, resendAfterSeconds: budget.resendSeconds };
}

/**
 * Step 2a. Is this the flow's code? A wrong code counts and the owner's count locks the flow. A right code is NOT
 * spent: the caller still checks the second factor, then calls `consumeLoginCode`. `userId` is null for a new address,
 * whose caller opens a sign-up instead (`openSignUp`).
 */
export async function checkLoginCode(
  deps: LoginCodeDeps,
  input: { flowId: string; code: string },
): Promise<{ userId: string | null; codeHash: string }> {
  const budget = requireBudget(deps);
  const now = deps.now();
  // One locked read decides the count and the compare, so a burst of guesses is checked one at a time.
  const outcome = await transaction(
    deps.sql,
    async (tx): Promise<{ userId: string | null; codeHash: string } | LoginCodeError> => {
      const flow = await lockFlow(tx, input.flowId);
      if (flow && (flow.consumed_at || flow.status === 'consumed')) return new LoginCodeError(INVALID, 'auth.code_invalid');
      if (!flow || new Date(flow.expires_at) <= now) return new LoginCodeError(EXPIRED, 'auth.code_expired');
      if (flow.status === 'locked' || flow.attempts >= budget.maxAttempts) return tooMany(flow, now);
      const presented = Buffer.from(codeHash(budget.subjectKey, flow.id, input.code.replace(/\s/g, '')), 'hex');
      const stored = Buffer.from(flow.code_hash, 'hex');
      const right = presented.length === stored.length && timingSafeEqual(presented, stored) && flow.status === 'code_sent';
      if (!right) {
        const attempts = flow.attempts + 1;
        const lock = attempts >= budget.maxAttempts;
        await tx`UPDATE auth_flows SET attempts = ${attempts}, status = ${lock ? 'locked' : flow.status} WHERE id = ${flow.id}`;
        return lock ? tooMany(flow, now) : new LoginCodeError(INVALID, 'auth.code_invalid');
      }
      if (flow.user_id === null) return { userId: null, codeHash: flow.code_hash };
      // The owner may have turned mailed codes off after this one was sent (I-account-lifecycle-07): it no longer signs in.
      const on = await tx<Array<{ id: string }>>`SELECT id FROM users WHERE id = ${flow.user_id} AND email_code_signin`;
      if (!on[0]) return new LoginCodeError(INVALID, 'auth.code_invalid');
      return { userId: flow.user_id, codeHash: flow.code_hash };
    },
    { isolation: 'read committed' },
  );
  if (outcome instanceof LoginCodeError) throw outcome;
  return outcome;
}

/**
 * Step 2b for a new address: its right code is spent and a sign-up opens, in one transaction, so two right answers at once
 * open one. The sign-up is a second flow (kind `signup`) for the same address, holding the hash of a ticket only this
 * caller has; `finishSignUp` (sign-up.ts) makes the account from it.
 */
export async function openSignUp(deps: LoginCodeDeps, input: { flowId: string; codeHash: string }): Promise<SignUpTicket> {
  const budget = requireBudget(deps);
  const now = deps.now();
  const ticket = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + MAX_SIGN_UP_SECONDS * 1000);
  const flowId = await transaction(
    deps.sql,
    async (tx) => {
      const spent = await tx<Array<{ subject_hash: string }>>`
        UPDATE auth_flows SET status = 'consumed', consumed_at = ${now}
        WHERE id = ${input.flowId} AND kind = 'login_code' AND status = 'code_sent' AND code_hash = ${input.codeHash}
          AND user_id IS NULL AND consumed_at IS NULL AND expires_at > ${now}
        RETURNING subject_hash
      `;
      if (!spent[0]) throw new LoginCodeError(INVALID, 'auth.code_invalid');
      const opened = await tx<Array<{ id: string }>>`
        INSERT INTO auth_flows (kind, subject_hash, user_id, code_hash, status, expires_at, created_at)
        VALUES ('signup', ${spent[0].subject_hash}, NULL, ${signUpTicketHash(budget.subjectKey, ticket)}, 'code_sent', ${expiresAt}, ${now})
        RETURNING id
      `;
      return opened[0]!.id;
    },
    { isolation: 'read committed' },
  );
  return { flowId, ticket };
}

/**
 * Step 2b. Spend the code: a compare-and-swap from `code_sent` on the hash `check` matched, so two right answers at once
 * make one session, and a resend that landed in between (a new hash) leaves the old code unable to spend.
 */
export async function consumeLoginCode(deps: LoginCodeDeps, input: { flowId: string; codeHash: string }): Promise<void> {
  const spent = await deps.sql<Array<{ id: string }>>`
    UPDATE auth_flows SET status = 'consumed', consumed_at = ${deps.now()}
    WHERE id = ${input.flowId} AND kind = 'login_code' AND status = 'code_sent' AND code_hash = ${input.codeHash}
      AND consumed_at IS NULL AND expires_at > ${deps.now()}
      AND EXISTS (SELECT 1 FROM users WHERE users.id = auth_flows.user_id AND users.email_code_signin)
    RETURNING id
  `;
  if (!spent[0]) throw new LoginCodeError(INVALID, 'auth.code_invalid');
}
