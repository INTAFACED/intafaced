import { parseAmount, type Amount } from '@intafaced/ledger-client';

const TRADE_RECURRING_TOPUP_CAP_ENV = 'TRADE_RECURRING_TOPUP_CAP';

const ASSET = /^[A-Z0-9]{2,16}$/;

function readAssetCaps(env: Record<string, string | undefined>, key: string): Map<string, Amount> {
  const raw = env[key]?.trim() ?? '';
  const caps = new Map<string, Amount>();
  if (raw === '') return caps;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${key} must be a JSON map of asset to decimal string; refusing to boot`, { cause });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${key} must be a JSON map of asset to decimal string; refusing to boot`);
  }
  for (const [asset, value] of Object.entries(parsed)) {
    let cap: Amount | null = null;
    try {
      cap = typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? parseAmount(value) : null;
    } catch {
      cap = null;
    }
    if (!ASSET.test(asset) || cap === null || cap <= 0n) {
      throw new Error(`${key} ${JSON.stringify(asset)} must be a positive decimal string; refusing to boot`);
    }
    caps.set(asset, cap);
  }
  return caps;
}

export function loadRecurringTopUpCap(env: Record<string, string | undefined>): ReadonlyMap<string, Amount> {
  return readAssetCaps(env, TRADE_RECURRING_TOPUP_CAP_ENV);
}
