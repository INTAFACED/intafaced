import type { Queryable } from '@intafaced/db';
import type { PendingQuery, Row, Sql } from 'postgres';
import { AuthError } from './auth-service.js';

type Fragment = PendingQuery<Row[]>;

export type AttemptKind = 'password' | 'mfa';

export interface AttemptPolicy {
  readonly maxFailures: number;
  readonly windowSeconds: number;
  readonly lockSeconds: number;
  readonly maxConsecutiveFailures: number | null;
  readonly longLockSeconds: number;
}

const DAY_SECONDS = 24 * 60 * 60;

export const ATTEMPT_POLICY: Readonly<Record<AttemptKind, AttemptPolicy>> = {
  password: { maxFailures: 10, windowSeconds: 15 * 60, lockSeconds: 15 * 60, maxConsecutiveFailures: null, longLockSeconds: DAY_SECONDS },
  mfa: { maxFailures: 5, windowSeconds: 10 * 60, lockSeconds: 15 * 60, maxConsecutiveFailures: 20, longLockSeconds: DAY_SECONDS },
};

const reservedFor: unique symbol = Symbol('reservedFor');

export interface Reservation<K extends AttemptKind = AttemptKind> {
  readonly [reservedFor]: K;
  readonly userId: string;
  readonly lockedForSeconds: number | null;
}

function tooManyAttempts(retryAfterSeconds: number): AuthError {
  return new AuthError('Too many attempts. Try again later.', 'auth.too_many_attempts', { retryAfterSeconds });
}

export async function reserveAttempt<K extends AttemptKind>(sql: Sql, userId: string, kind: K, now?: Date): Promise<Reservation<K>> {
  const { maxFailures, windowSeconds, lockSeconds, maxConsecutiveFailures, longLockSeconds } = ATTEMPT_POLICY[kind];
  const at = sql`COALESCE(${now ?? null}::timestamptz, now())`;
  const stale = sql`(a.locked_until <= ${at} OR a.window_started_at <= ${at} - make_interval(secs => ${windowSeconds}::int))`;
  const nextFailures = sql`(CASE WHEN ${stale} THEN 1 ELSE a.failures + 1 END)`;
  const lockFor = (failures: Fragment, consecutive: Fragment) => sql`
    CASE ${
      maxConsecutiveFailures === null
        ? sql``
        : sql`WHEN ${consecutive} >= ${maxConsecutiveFailures}::int THEN ${at} + make_interval(secs => ${longLockSeconds}::int)`
    }
         WHEN ${failures} >= ${maxFailures}::int THEN ${at} + make_interval(secs => ${lockSeconds}::int) END`;
  const reserved = await sql<Array<{ locked_seconds: number | null }>>`
    INSERT INTO auth_attempts AS a (user_id, kind, failures, consecutive_failures, window_started_at, locked_until, updated_at)
    VALUES (${userId}, ${kind}, 1, 1, ${at}, ${lockFor(sql`1`, sql`1`)}, ${at})
    ON CONFLICT (user_id, kind) DO UPDATE SET
      failures = ${nextFailures},
      consecutive_failures = a.consecutive_failures + 1,
      window_started_at = CASE WHEN ${stale} THEN ${at} ELSE a.window_started_at END,
      locked_until = ${lockFor(nextFailures, sql`(a.consecutive_failures + 1)`)},
      updated_at = ${at}
    WHERE a.locked_until IS NULL OR a.locked_until <= ${at}
    RETURNING CASE WHEN a.locked_until IS NULL THEN NULL
                   ELSE round(extract(epoch FROM (a.locked_until - ${at})))::int END AS locked_seconds`;
  if (reserved.length > 0) return { [reservedFor]: kind, userId, lockedForSeconds: reserved[0]!.locked_seconds ?? null };
  const rows = await sql<Array<{ retry: number | null }>>`
    SELECT GREATEST(1, ceil(extract(epoch FROM (locked_until - ${at}))))::int AS retry
    FROM auth_attempts WHERE user_id = ${userId} AND kind = ${kind}`;
  throw tooManyAttempts(rows[0]?.retry ?? lockSeconds);
}

export async function assertNotLocked(sql: Sql, userId: string, kind: AttemptKind, now?: Date): Promise<void> {
  const rows = await sql<Array<{ retry: number }>>`
    SELECT GREATEST(1, ceil(extract(epoch FROM (locked_until - COALESCE(${now ?? null}::timestamptz, now())))))::int AS retry
    FROM auth_attempts
    WHERE user_id = ${userId} AND kind = ${kind} AND locked_until > COALESCE(${now ?? null}::timestamptz, now())`;
  if (rows[0]) throw tooManyAttempts(rows[0].retry);
}

export async function recordSuccess(sql: Queryable, userId: string, ...kinds: AttemptKind[]): Promise<void> {
  if (kinds.length === 0) return;
  await sql`DELETE FROM auth_attempts WHERE user_id = ${userId} AND kind IN ${sql(kinds)}`;
}
