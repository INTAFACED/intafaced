/**
 * THE ONE SAFE WAY TO SPEND A RECOVERY CODE (outside sign-in itself).
 *
 * Failures this prevents:
 *  1. Online guessing. A recovery code was checked with no attempt counter, so a
 *     session holder could try codes without limit. Every redemption here first
 *     calls `reserveAttempt(sql, userId, 'mfa')` (attempt-lockout.ts): the guess
 *     is counted BEFORE it is checked, shares the budget with login and step-up,
 *     and a locked account is refused before any code is read.
 *  2. Double spend & cross-writer races. The claim and the downstream mutation
 *     run in ONE transaction under `SELECT ... FROM users WHERE id = $1 FOR UPDATE`.
 *     Two parallel redeems (or racing passkey verify/unenrol/mint/revoke writers)
 *     serialise on the user row, so the second redeem no longer sees the spent code.
 *  3. Transactional rollback vs commit. Because the code removal and the downstream
 *     mutation (`act(tx)`) share one transaction, a rolled-back downstream mutation
 *     atomically restores the code (without ever reviving a previously retired code),
 *     while a committed mutation permanently spends it and cannot reuse it. All
 *     read-only preconditions (session ownership, key ownership, scopes) still run
 *     BEFORE `reserveAttempt` so bad requests never act as a guessing oracle.
 *
 * On a committed redemption the `mfa` counter is cleared (`recordSuccess`) inside the
 * same transaction. Any rolled-back exit leaves the reservation standing.
 */
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { recordSuccess, reserveAttempt } from './attempt-lockout.js';
import { AuthError } from './auth-service.js';
import { indexOfVerifiedRecoveryCode } from './passwords.js';
import { PlaceDoor, PlaceDoorError } from './place-door.js';

const RecoveryUserRow = z.object({ status: z.string(), recovery_code_hashes: z.unknown() });
const LockedSessionRow = z.object({ id: z.string(), user_id: z.string() });

export type RecoveryRedeemCode = 'auth.recovery_missing' | 'auth.recovery_spent' | 'auth.recovery_invalid' | 'auth.not_found';

/** Builds the caller's own error class, so each module keeps its public error type. */
export type RecoveryErrorFactory = (message: string, code: RecoveryRedeemCode) => Error;

export function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

/** Postgres foreign-key violation: the user row the attempt row points at does not exist. */
function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === '23503';
}

/**
 * Reserve an `mfa` attempt, then in ONE row-locked transaction verify and spend `code`
 * (supporting both legacy SHA-256 hashes and salted password hashes), run `act(tx)`,
 * and clear the `mfa` attempt counter. A thrown error inside `act(tx)` rolls back
 * the transaction and restores the recovery code atomically; a committed mutation
 * permanently consumes it. Do every read-only precondition BEFORE calling this, so a
 * refusal unrelated to the code never costs a guess or a code.
 */
export async function redeemRecoveryCode<T>(
  sql: Sql,
  input: { userId: string; code: unknown; make: RecoveryErrorFactory; beforeCode?: (tx: Queryable) => Promise<void> },
  act: (tx: Queryable) => Promise<T>,
): Promise<T> {
  const trimmed = typeof input.code === 'string' ? input.code.trim() : '';
  if (!trimmed) throw input.make('Recovery code missing', 'auth.recovery_missing');
  try {
    await reserveAttempt(sql, input.userId, 'mfa');
  } catch (err) {
    if (isForeignKeyViolation(err)) throw input.make('User not found', 'auth.not_found');
    throw err;
  }
  return transaction(
    sql,
    async (tx) => {
      const rows = RecoveryUserRow.array().parse(
        await tx`
          SELECT status, recovery_code_hashes FROM users WHERE id = ${input.userId} FOR UPDATE
        `,
      );
      const user = rows[0];
      if (!user) throw input.make('User not found', 'auth.not_found');
      if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
      if (input.beforeCode) await input.beforeCode(tx);
      const hashes = asStringList(user.recovery_code_hashes);
      if (hashes.length === 0) throw input.make('Recovery code spent', 'auth.recovery_spent');
      const idx = await indexOfVerifiedRecoveryCode(hashes, trimmed);
      if (idx < 0) throw input.make('Recovery code invalid', 'auth.recovery_invalid');
      const next = hashes.slice(0, idx).concat(hashes.slice(idx + 1));
      await tx`UPDATE users SET recovery_code_hashes = ${tx.json(next as never)}, updated_at = now() WHERE id = ${input.userId}`;
      const result = await act(tx);
      await recordSuccess(tx, input.userId, 'mfa');
      return result;
    },
    { isolation: 'read committed' },
  );
}

/**
 * The session must be live AND belong to `userId`. The old modules checked only
 * liveness, so a caller could name somebody else's live session. Read-only; call
 * it before `redeemRecoveryCode`.
 */
export async function assertOwnLiveSession(sql: Sql, userId: string, sessionId: string): Promise<{ id: string; userId: string }> {
  const live = await new PlaceDoor(sql).assertSessionLive(sessionId);
  if (live.userId !== userId) throw new PlaceDoorError('Session not found', 'auth.session_denied');
  return live;
}

/**
 * Re-checks under `sessions FOR UPDATE` inside `redeemRecoveryCode` (after the user row lock
 * and before recovery-code comparison) that the session is still live and owned by `userId`.
 */
export async function assertOwnLiveSessionLocked(
  tx: Queryable,
  userId: string,
  sessionId: string,
): Promise<{ id: string; userId: string }> {
  const rows = LockedSessionRow.array().parse(
    await tx`
      SELECT id, user_id FROM sessions
       WHERE id = ${sessionId} AND user_id = ${userId} AND revoked = false AND expires_at > now()
       FOR UPDATE
    `,
  );
  if (!rows[0]) throw new PlaceDoorError('Session is revoked', 'auth.session_revoked');
  return { id: rows[0].id, userId: rows[0].user_id };
}

/**
 * The key must exist, be live, and belong to `userId`. Read-only, before the claim,
 * so naming a bogus or foreign key answers the same whatever code was sent and
 * costs no code and no attempt.
 */
export async function assertOwnLiveApiKey(
  sql: Sql,
  userId: string,
  keyId: string,
  make: RecoveryErrorFactory,
): Promise<{ scopes: string[] }> {
  const rows = await sql<
    Array<{ scopes: string[] }>
  >`SELECT scopes FROM api_keys WHERE id = ${keyId} AND user_id = ${userId} AND revoked = false`;
  if (!rows[0]) throw make('API key not found', 'auth.not_found');
  return { scopes: rows[0].scopes };
}
