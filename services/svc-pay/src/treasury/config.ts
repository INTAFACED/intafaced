import { parseAmount, type Amount } from '@intafaced/ledger-client';

const PAY_TREASURY_LIMITS_ENV = 'PAY_TREASURY_EXPOSURE_LIMITS';

const PAY_TREASURY_MODE_ENV = 'PAY_TREASURY_LIMITS';
export type TreasuryMode = 'off' | 'required';

export function loadTreasuryMode(env: Record<string, string | undefined>): TreasuryMode {
  const raw = env[PAY_TREASURY_MODE_ENV];
  if (raw === undefined) return 'off';
  if (raw === 'off' || raw === 'required') return raw;
  throw new Error(`${PAY_TREASURY_MODE_ENV} must be "off" or "required" (got ${JSON.stringify(raw)}); refusing to boot`);
}

export interface TreasuryLimits {
  readonly byAsset: ReadonlyMap<string, Amount>;
  readonly invalid: readonly string[];
}

export function loadTreasuryLimits(env: Record<string, string | undefined>): TreasuryLimits {
  const raw = env[PAY_TREASURY_LIMITS_ENV]?.trim();
  const byAsset = new Map<string, Amount>();
  const invalid: string[] = [];
  if (!raw) return { byAsset, invalid };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { byAsset, invalid: ['<whole value is not JSON>'] };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { byAsset, invalid: ['<not an object>'] };
  for (const [asset, value] of Object.entries(parsed)) {
    try {
      if (typeof value !== 'string' || asset.trim() === '') throw new Error('not a decimal string');
      const amount = parseAmount(value);
      if (amount <= 0n) throw new Error('not positive');
      byAsset.set(asset, amount);
    } catch {
      invalid.push(asset);
    }
  }
  return { byAsset, invalid };
}
