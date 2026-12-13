import type { Sql } from 'postgres';
import type { ApiKeyMinter } from './mint-api-key-ip.js';
import {
  assertOwnLiveApiKey,
  assertOwnLiveSession,
  assertOwnLiveSessionLocked,
  redeemRecoveryCode,
  type RecoveryRedeemCode,
} from './recovery-redeem.js';

class RedeemRecoveryRevokeKeyError extends Error {
  constructor(
    message: string,
    readonly code: RecoveryRedeemCode,
  ) {
    super(message);
    this.name = 'RedeemRecoveryRevokeKeyError';
  }
}

const make = (message: string, code: RecoveryRedeemCode) => new RedeemRecoveryRevokeKeyError(message, code);

function recoveryCodeRevokesApiKey(code: unknown): void {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed) {
    throw make('Recovery code missing', 'auth.recovery_missing');
  }
}

export async function revokeApiKeyAfterRecoveryCode(
  minter: ApiKeyMinter,
  sql: Sql,
  input: { userId: string; sessionId: string; keyId: string; code: string },
): Promise<{ revokedKeyId: string; sessionId: string }> {
  recoveryCodeRevokesApiKey(input.code);
  const live = await assertOwnLiveSession(sql, input.userId, input.sessionId);
  await assertOwnLiveApiKey(sql, input.userId, input.keyId, make);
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
    async (tx) => {
      const revoked = await minter.revokeApiKey(input.userId, input.keyId, 'owner', tx);
      if (!revoked) throw make('API key not found', 'auth.not_found');
      return { revokedKeyId: input.keyId, sessionId: live.id };
    },
  );
}
