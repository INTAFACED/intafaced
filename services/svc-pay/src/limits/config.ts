import { parseAmount, type Amount } from '@intafaced/ledger-client';

export const PAY_WITHDRAWAL_LIMITS_ENV = 'PAY_WITHDRAWAL_LIMITS_BY_TIER';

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

export interface WithdrawalLimits {
  readonly byTier: ReadonlyMap<string, ReadonlyMap<string, WithdrawalLimit>>;
  readonly invalid: readonly string[];
}

export function loadWithdrawalLimits(env: Record<string, string | undefined>): WithdrawalLimits {
  const raw = env[PAY_WITHDRAWAL_LIMITS_ENV]?.trim();
  const byTier = new Map<string, Map<string, WithdrawalLimit>>();
  const invalid: string[] = [];
  if (!raw) return { byTier, invalid };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { byTier, invalid: ['<whole value is not JSON>'] };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { byTier, invalid: ['<not an object>'] };
  for (const [tier, assets] of Object.entries(parsed)) {
    if (!assets || typeof assets !== 'object' || Array.isArray(assets)) {
      invalid.push(tier);
      continue;
    }
    for (const [asset, value] of Object.entries(assets)) {
      try {
        const v = value as { perTx?: unknown; rolling24h?: unknown } | null;
        if (!v || typeof v.perTx !== 'string' || typeof v.rolling24h !== 'string' || asset.trim() === '')
          throw new Error('not decimal strings');
        const perTx = parseAmount(v.perTx);
        const rolling24h = parseAmount(v.rolling24h);
        if (perTx <= 0n || rolling24h <= 0n) throw new Error('not positive');
        const forTier = byTier.get(tier) ?? new Map<string, WithdrawalLimit>();
        forTier.set(asset, { perTx, rolling24h });
        byTier.set(tier, forTier);
      } catch {
        invalid.push(`${tier}/${asset}`);
      }
    }
  }
  return { byTier, invalid };
}
