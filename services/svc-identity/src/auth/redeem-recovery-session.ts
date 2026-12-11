import type { Sql } from 'postgres';
import { assertOwnLiveSession, assertOwnLiveSessionLocked, redeemRecoveryCode, type RecoveryRedeemCode } from './recovery-redeem.js';

class RedeemRecoverySessionError extends Error {
  constructor(
    message: string,
    readonly code: RecoveryRedeemCode,
  ) {
    super(message);
    this.name = 'RedeemRecoverySessionError';
  }
}

const make = (message: string, code: RecoveryRedeemCode) => new RedeemRecoverySessionError(message, code);

function recoveryCodeOpensSession(code: unknown): void {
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
  return redeemRecoveryCode(
    sql,
    {
      userId: input.userId,
      code: input.code,
      make,
      beforeCode: async (tx) => {
        await assertOwnLiveSessionLocked(tx, input.userId, live.id);
      },
    },
    async () => live,
  );
}
