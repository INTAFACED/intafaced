import { parseAmount, type Amount } from '@intafaced/ledger-client';

const TRADE_GRID_COUNT_MIN_ENV = 'TRADE_GRID_COUNT_MIN';
const TRADE_GRID_COUNT_MAX_ENV = 'TRADE_GRID_COUNT_MAX';
const TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS_ENV = 'TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS';
const TRADE_GRID_PRESET_SOURCE_ENV = 'TRADE_GRID_PRESET_SOURCE';
const TRADE_BOTS_WITHDRAW_DAILY_CAP_ENV = 'TRADE_BOTS_WITHDRAW_DAILY_CAP';

export const GRID_COUNT_FLOOR = 2;

export interface GridPolicy {
  readonly countRange: { readonly min: number; readonly max: number } | null;
  readonly boundsMaxDistanceBps: number | null;
  readonly presetSource: null;
  readonly withdrawDailyCap: ReadonlyMap<string, Amount>;
}

const ASSET = /^[A-Z0-9]{2,16}$/;

export function readAssetCaps(env: Record<string, string | undefined>, key: string): Map<string, Amount> {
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

function readCount(env: Record<string, string | undefined>, key: string): number | null {
  const raw = env[key]?.trim() ?? '';
  if (raw === '') return null;
  if (!/^\d+$/.test(raw)) throw new Error(`${key} must be a whole number (got ${JSON.stringify(raw)}); refusing to boot`);
  return Number(raw);
}

export function loadGridPolicy(env: Record<string, string | undefined>): GridPolicy {
  const min = readCount(env, TRADE_GRID_COUNT_MIN_ENV);
  const max = readCount(env, TRADE_GRID_COUNT_MAX_ENV);
  if (min !== null && min < GRID_COUNT_FLOOR) {
    throw new Error(`${TRADE_GRID_COUNT_MIN_ENV} must be at least ${GRID_COUNT_FLOOR} (got ${min}); refusing to boot`);
  }
  if (min !== null && max !== null && max < min) {
    throw new Error(`${TRADE_GRID_COUNT_MAX_ENV} (${max}) is below ${TRADE_GRID_COUNT_MIN_ENV} (${min}); refusing to boot`);
  }
  const band = readCount(env, TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS_ENV);
  if (band !== null && band < 1) {
    throw new Error(`${TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS_ENV} must be at least 1 (got ${band}); refusing to boot`);
  }
  const source = env[TRADE_GRID_PRESET_SOURCE_ENV]?.trim() ?? '';
  if (source !== '') {
    throw new Error(`${TRADE_GRID_PRESET_SOURCE_ENV} is set, but no grid backtest source is built; leave it blank. Refusing to boot`);
  }
  return {
    countRange: min !== null && max !== null ? { min, max } : null,
    boundsMaxDistanceBps: band,
    presetSource: null,
    withdrawDailyCap: readAssetCaps(env, TRADE_BOTS_WITHDRAW_DAILY_CAP_ENV),
  };
}
