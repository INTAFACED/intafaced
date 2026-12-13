import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { AlgoQuotedMark } from './types.js';

export interface AlgoMarkPolicy {
  readonly maxAgeSeconds: number;
}

export const DEFAULT_ALGO_MARK_POLICY: AlgoMarkPolicy = {
  maxAgeSeconds: 300,
};

const ALGO_MARK_UNUSABLE = 'trade.algo_mark_unusable' as const;
const ALGO_MARK_MISSING = 'trade.algo_mark_missing' as const;
const ALGO_MARK_INVALID = 'trade.algo_mark_invalid' as const;

export type AlgoMarkErrorCode = typeof ALGO_MARK_UNUSABLE | typeof ALGO_MARK_MISSING | typeof ALGO_MARK_INVALID;

export interface AlgoMarkCheck {
  readonly ok: boolean;
  readonly reason?: string;
  readonly code?: AlgoMarkErrorCode;
}

const OK: AlgoMarkCheck = { ok: true };

export function acceptableForAlgo(mark: AlgoQuotedMark, now: Date, policy: AlgoMarkPolicy = DEFAULT_ALGO_MARK_POLICY): AlgoMarkCheck {
  if (mark.price <= 0n) {
    return {
      ok: false,
      code: ALGO_MARK_INVALID,
      reason: `${mark.marketId}: non-positive mark ${formatAmount(mark.price)}`,
    };
  }

  const ageSeconds = (now.getTime() - mark.asOf.getTime()) / 1_000;
  if (Number.isNaN(ageSeconds)) {
    return {
      ok: false,
      code: ALGO_MARK_UNUSABLE,
      reason: `${mark.marketId}: mark asOf is not a valid date`,
    };
  }
  if (ageSeconds > policy.maxAgeSeconds) {
    return {
      ok: false,
      code: ALGO_MARK_UNUSABLE,
      reason: `${mark.marketId}: mark is ${Math.round(ageSeconds)}s old, limit ${policy.maxAgeSeconds}s`,
    };
  }
  if (ageSeconds < -30) {
    return {
      ok: false,
      code: ALGO_MARK_UNUSABLE,
      reason: `${mark.marketId}: mark is dated ${Math.round(-ageSeconds)}s in the future`,
    };
  }
  return OK;
}

export function algoMarkMissing(marketId: string): AlgoMarkCheck {
  return {
    ok: false,
    code: ALGO_MARK_MISSING,
    reason: `${marketId}: no mark available — refusing algo slice rather than inventing a price`,
  };
}

export function withinPriceBand(side: 'buy' | 'sell', reference: Amount, limit: Amount | null): boolean {
  if (limit === null) return true;
  if (side === 'buy') return reference <= limit;
  return reference >= limit;
}
