import type { FundingRateQuote, FundingRateSource } from './funding-tick.js';

export interface FundingRateEntry extends FundingRateQuote {
  asOfMs: number;
  periodEndIso?: string;
}

export interface FundingRatePolicy {
  maxAgeMs?: number;
}

function isFiniteDecimal(s: string): boolean {
  return /^-?\d+(\.\d+)?$/.test(s.trim());
}

function isRateFresh(entry: FundingRateEntry, atMs: number, maxAgeMs: number): boolean {
  if (maxAgeMs <= 0) return true;
  return atMs - entry.asOfMs <= maxAgeMs && atMs >= entry.asOfMs;
}

export function memoryFundingRateBook(opts?: { now?: () => number; policy?: FundingRatePolicy }): {
  set(entry: FundingRateEntry): void;
  clear(marketId: string): void;
  peek(marketId: string): FundingRateEntry | null;
  source(policy?: FundingRatePolicy): FundingRateSource;
} {
  const byMarket = new Map<string, FundingRateEntry>();
  const now = opts?.now ?? (() => Date.now());
  const defaultPolicy = opts?.policy ?? {};

  function resolve(marketId: string, atMs: number, policy?: FundingRatePolicy): FundingRateQuote | null {
    const e = byMarket.get(marketId);
    if (!e) return null;
    if (e.marketId !== marketId) return null;
    const maxAge = policy?.maxAgeMs ?? defaultPolicy.maxAgeMs;
    if (maxAge === undefined) return null;
    if (!isRateFresh(e, atMs, maxAge)) return null;
    if (!isFiniteDecimal(e.rate)) return null;
    if (!e.periodId || e.periodId.trim() === '') return null;
    return {
      rate: e.rate.trim(),
      periodId: e.periodId,
      marketId: e.marketId,
    };
  }

  return {
    set(entry) {
      byMarket.set(entry.marketId, entry);
    },
    clear(marketId) {
      byMarket.delete(marketId);
    },
    peek(marketId) {
      return byMarket.get(marketId) ?? null;
    },
    source(policy) {
      return {
        async quote({ marketId, at }) {
          return resolve(marketId, at.getTime(), policy);
        },
      };
    },
  };
}

export function fixedFundingRateSource(quote: FundingRateQuote | null): FundingRateSource {
  return {
    async quote({ marketId }) {
      if (!quote) return null;
      if (quote.marketId !== marketId) return null;
      if (!isFiniteDecimal(quote.rate)) return null;
      return quote;
    },
  };
}

export function periodIdFor(marketId: string, periodStartIso: string): string {
  return `${marketId}:${periodStartIso}`;
}

export function preferFundingRateSource(primary: FundingRateSource, fallback: FundingRateSource): FundingRateSource {
  return {
    async quote(input) {
      return (await primary.quote(input)) ?? fallback.quote(input);
    },
  };
}
