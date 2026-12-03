/**
 * Redeem a one-time recovery code against a live session of the same user.
 * Refuse if the code is missing, spent, or wrong. The session must be live and owned by `userId`.
 * Returns the existing session; it does not create or upgrade one (sign-in with a recovery code is
 * `auth.login` / `auth.stepUp`). No invented challenge. No invented session.
 * Spends the code through `redeemRecoveryCode` (recovery-redeem.ts): the `mfa` attempt is
 * reserved first, the code is claimed under `SELECT ... FOR UPDATE`, so it can never be
 * used twice, and a success clears the counter.
 */
import type { Sql } from 'postgres';
import { z } from 'zod';
import { PlaceDoorError } from './place-door.js';
import { assertOwnLiveSession, redeemRecoveryCode, type RecoveryRedeemCode } from './recovery-redeem.js';

const SessionRow = z.object({ id: z.string(), user_id: z.string() });

export class RedeemRecoverySessionError extends Error {
  constructor(
    message: string,
    readonly code: RecoveryRedeemCode,
  ) {
    super(message);
    this.name = 'RedeemRecoverySessionError';
  }
}

const make = (message: string, code: RecoveryRedeemCode) => new RedeemRecoverySessionError(message, code);

export function recoveryCodeOpensSession(code: unknown): void {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed) {
    throw make('Recovery code missing', 'auth.recovery_missing');
  }
}

export async function openLiveSessionAfterRecoveryCode(
  sql: Sql,
  input: { userId: string; sessionId: string; code: string },
): Promise<{ id: string; userId: string }> {
  recoveryCodeOpensSession(input.code);
  const live = await assertOwnLiveSession(sql, input.userId, input.sessionId);
  return redeemRecoveryCode(sql, { userId: input.userId, code: input.code, make }, async (tx) => {
    const rows = SessionRow.array().parse(
      await tx`
      SELECT id, user_id FROM sessions
       WHERE id = ${live.id} AND user_id = ${input.userId} AND revoked = false AND expires_at > now()
       FOR UPDATE
    `,
    );
    if (!rows[0]) throw new PlaceDoorError('Session is revoked', 'auth.session_revoked');
    return live;
  });
}
