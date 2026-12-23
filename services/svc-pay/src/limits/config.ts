import type { Amount } from '@intafaced/ledger-client';

const PAY_WITHDRAWAL_LIMITS_MODE_ENV = 'PAY_WITHDRAWAL_LIMITS';
export type WithdrawalLimitMode = 'off' | 'required';

export function loadWithdrawalLimitMode(env: Record<string, string | undefined>): WithdrawalLimitMode {
  const raw = env[PAY_WITHDRAWAL_LIMITS_MODE_ENV];
  if (raw === undefined) return 'off';
  if (raw === 'off' || raw === 'required') return raw;
  throw new Error(`${PAY_WITHDRAWAL_LIMITS_MODE_ENV} must be "off" or "required" (got ${JSON.stringify(raw)}); refusing to boot`);
}

export interface WithdrawalLimit {
  readonly perTx: Amount;
  readonly rolling24h: Amount;
}
