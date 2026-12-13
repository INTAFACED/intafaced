import { compare, parseAmount, type Amount } from '@intafaced/ledger-client';
import { TERMINAL_STATUSES, TRADE_STATUSES } from './state.js';

export const ONGOING_TRADE_STATUSES = TRADE_STATUSES.filter((status) => !TERMINAL_STATUSES.has(status));

export interface PairBounds {
  min: Amount;
  max: Amount;
}

export type PairLimitConfig = { status: 'unset' } | { status: 'invalid' } | { status: 'active'; pairs: ReadonlyMap<string, PairBounds> };

export interface BuyerCancelLimit {
  limit: number | null;
  windowHours: number | null;
}

export interface TakeLimits {
  activeOrderCap: number | null;
  pairLimits: PairLimitConfig;
  buyerCancels: BuyerCancelLimit;
}

export const BUYER_CANCEL_REASON_PREFIX = 'buyer.';
export const BUYER_TIMEOUT_REASON = 'timeout.payment_window_elapsed';

const DECIMAL = /^\d{1,20}(\.\d{1,18})?$/;
const PAIR = /^[A-Z0-9]{2,16}\/[A-Z]{3}$/;

function pairKey(asset: string, fiat: string): string {
  return `${asset.toUpperCase()}/${fiat.toUpperCase()}`;
}

export function parseActiveOrderCap(raw: number | null | undefined): number | null {
  if (raw == null || !Number.isSafeInteger(raw) || raw < 1) return null;
  return raw;
}

export function parseBuyerCancelLimit(limit: number | null | undefined, windowHours: number | null | undefined): BuyerCancelLimit {
  const l = parseActiveOrderCap(limit);
  const w = parseActiveOrderCap(windowHours);
  return l === null || w === null ? { limit: null, windowHours: null } : { limit: l, windowHours: w };
}

export function parsePairLimits(raw: unknown): PairLimitConfig {
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return { status: 'unset' };
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return { status: 'invalid' };
    }
  }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'invalid' };
  const pairs = new Map<string, PairBounds>();
  for (const [key, row] of Object.entries(parsed as Record<string, unknown>)) {
    if (!PAIR.test(key) || row == null || typeof row !== 'object' || Array.isArray(row)) return { status: 'invalid' };
    const { min, max, ...rest } = row as Record<string, unknown>;
    if (Object.keys(rest).length > 0) return { status: 'invalid' };
    if (typeof min !== 'string' || typeof max !== 'string' || !DECIMAL.test(min) || !DECIMAL.test(max)) return { status: 'invalid' };
    const bounds = { min: parseAmount(min), max: parseAmount(max) };
    if (compare(bounds.min, bounds.max) > 0) return { status: 'invalid' };
    pairs.set(key, bounds);
  }
  if (pairs.size === 0) return { status: 'invalid' };
  return { status: 'active', pairs };
}

export type PairRefusal =
  { code: 'p2p.config_unset'; reason: 'unset' | 'invalid' | 'pair_unlisted' } | { code: 'p2p.pair_limit_exceeded'; bounds: PairBounds };

export function pairLimitRefusal(config: PairLimitConfig, input: { asset: string; fiat: string; fiatAmount: Amount }): PairRefusal | null {
  if (config.status !== 'active') return { code: 'p2p.config_unset', reason: config.status };
  const bounds = config.pairs.get(pairKey(input.asset, input.fiat));
  if (!bounds) return { code: 'p2p.config_unset', reason: 'pair_unlisted' };
  if (compare(input.fiatAmount, bounds.min) < 0 || compare(input.fiatAmount, bounds.max) > 0) {
    return { code: 'p2p.pair_limit_exceeded', bounds };
  }
  return null;
}
