import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { recordSuccess, reserveAttempt, type Reservation } from './attempt-lockout.js';
import { AuthError } from './auth-service.js';
import { indexOfVerifiedRecoveryCode } from './passwords.js';
import { PlaceDoor, PlaceDoorError } from './place-door.js';

const RecoveryUserRow = z.object({ status: z.string(), recovery_code_hashes: z.unknown() });
const LockedSessionRow = z.object({ id: z.string(), user_id: z.string() });

export type RecoveryRedeemCode = 'auth.recovery_missing' | 'auth.recovery_spent' | 'auth.recovery_invalid' | 'auth.not_found';

export type RecoveryErrorFactory = (message: string, code: RecoveryRedeemCode) => Error;

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === '23503';
}

export async function redeemRecoveryCode<T>(
  sql: Sql,
  input: { userId: string; code: unknown; make: RecoveryErrorFactory; beforeCode?: (tx: Queryable) => Promise<void> },
  act: (tx: Queryable) => Promise<T>,
): Promise<T> {
  const trimmed = typeof input.code === 'string' ? input.code.trim() : '';
  if (!trimmed) throw input.make('Recovery code missing', 'auth.recovery_missing');
  let mfa: Reservation<'mfa'>;
  try {
    mfa = await reserveAttempt(sql, input.userId, 'mfa');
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
      const idx = await indexOfVerifiedRecoveryCode(mfa, hashes, trimmed);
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

export async function assertOwnLiveSession(sql: Sql, userId: string, sessionId: string): Promise<{ id: string; userId: string }> {
  const live = await new PlaceDoor(sql).assertSessionLive(sessionId);
  if (live.userId !== userId) throw new PlaceDoorError('Session not found', 'auth.session_denied');
  return live;
}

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
