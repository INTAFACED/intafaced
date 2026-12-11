import type { Sql } from 'postgres';
import { revokeAllApiKeys } from './revoke-all-api-keys.js';
import { redeemRecoveryCode, type RecoveryRedeemCode } from './recovery-redeem.js';

class RedeemRecoveryRevokeKeysError extends Error {
  constructor(
    message: string,
    readonly code: RecoveryRedeemCode,
  ) {
    super(message);
    this.name = 'RedeemRecoveryRevokeKeysError';
  }
}

const make = (message: string, code: RecoveryRedeemCode) => new RedeemRecoveryRevokeKeysError(message, code);

function recoveryCodeRevokesAllKeys(code: unknown): void {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed) {
    throw make('Recovery code missing', 'auth.recovery_missing');
  }
}

export async function revokeAllApiKeysAfterRecoveryCode(
  sql: Sql,
  input: { userId: string; code: string },
): Promise<{ userId: string; revoked: number }> {
  recoveryCodeRevokesAllKeys(input.code);
  return redeemRecoveryCode(sql, { userId: input.userId, code: input.code, make }, (tx) =>
    revokeAllApiKeys(tx, input.userId, input.userId),
  );
}
