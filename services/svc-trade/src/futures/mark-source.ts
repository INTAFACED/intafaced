import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { MarkRequest, MarkSource, QuotedMarkSource } from './liquidation-tick.js';
import {
  DEFAULT_FUTURES_MARK_POLICY,
  acceptableForLiquidation,
  type FuturesQuotedMark,
  type FuturesMarkProvenance,
  type MarkPolicy,
  type MarkQuality,
} from './mark-policy.js';

export interface FuturesMarkQuote {
  price: string;
  quality: MarkQuality;
  asOfMs: number;
  marketId: string;
  symbol?: string;
  provenance?: FuturesMarkProvenance;
}

export function toQuotedMark(input: FuturesMarkQuote): FuturesQuotedMark | null {
  if (!isPositiveDecimal(input.price)) return null;
  let price: Amount;
  try {
    price = parseAmount(input.price);
  } catch {
    return null;
  }
  if (price <= 0n) return null;
  return {
    marketId: input.marketId,
    symbol: input.symbol,
    price,
    asOf: new Date(input.asOfMs),
    quality: input.quality,
    ...(input.provenance ? { provenance: input.provenance } : {}),
  };
}

export function midFromBook(bestBid: string | null | undefined, bestAsk: string | null | undefined): string | null {
  if (bestBid == null || bestAsk == null || bestBid === '' || bestAsk === '') return null;
  try {
    const SCALE = 10n ** 18n;
    const bid = parseScaled(bestBid, SCALE);
    const ask = parseScaled(bestAsk, SCALE);
    if (bid <= 0n || ask <= 0n || ask < bid) return null;
    const mid = (bid + ask) / 2n;
    return formatScaled(mid, SCALE);
  } catch {
    return null;
  }
}

function parseScaled(s: string, scale: bigint): bigint {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('bad_decimal');
  const [w, f = ''] = t.split('.');
  const frac = (f + '0'.repeat(18)).slice(0, 18);
  return BigInt(w!) * scale + BigInt(frac || '0');
}

function formatScaled(v: bigint, scale: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / scale;
  const frac = (a % scale).toString().padStart(18, '0').replace(/0+$/, '');
  const body = frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
  return neg ? `-${body}` : body;
}

function markPriceFromQuote(quote: (input: MarkRequest) => Promise<FuturesQuotedMark | null>, policy: MarkPolicy): MarkSource['markPrice'] {
  return async (input) => {
    const q = await quote(input);
    if (!q) return null;
    if (!acceptableForLiquidation(q, null, input.at, policy).ok) return null;
    return formatAmount(q.price);
  };
}

export function memoryMarkBook(): {
  set(quote: FuturesMarkQuote): void;
  clear(marketId: string): void;
  source(policy?: MarkPolicy): QuotedMarkSource;
  quote(marketId: string, symbol?: string): FuturesQuotedMark | null;
} {
  // No clock here on purpose: `asOfMs` is when the feed OBSERVED the price, and
  // stamping it at read time is how a stale mark passes a staleness check.
  const byMarket = new Map<string, FuturesQuotedMark>();

  function raw(marketId: string, symbol?: string): FuturesQuotedMark | null {
    const q = byMarket.get(marketId);
    if (!q) return null;
    return symbol != null && q.symbol == null ? { ...q, symbol } : q;
  }

  return {
    set(quote) {
      const parsed = toQuotedMark(quote);
      if (parsed) byMarket.set(quote.marketId, parsed);
      else byMarket.delete(quote.marketId);
    },
    clear(marketId) {
      byMarket.delete(marketId);
    },
    quote(marketId, symbol) {
      return raw(marketId, symbol);
    },
    source(policy) {
      const p = policy ?? DEFAULT_FUTURES_MARK_POLICY;
      const quote = async (args: MarkRequest): Promise<FuturesQuotedMark | null> => raw(args.marketId, args.symbol);
      return {
        quote,
        markPrice: markPriceFromQuote(quote, p),
      };
    },
  };
}

export function markSourceFromBook(input: {
  provenance?: FuturesMarkProvenance;
  readBook: (
    marketId: string,
    authorisesSize: Amount | null,
  ) => Promise<{
    bestBid: string | null;
    bestAsk: string | null;
    last: string | null;
    observedAt?: Date | null;
  } | null>;
  policy?: MarkPolicy;
  now?: () => Date;
}): QuotedMarkSource {
  const policy = input.policy ?? DEFAULT_FUTURES_MARK_POLICY;
  void input.now;

  const quote = async (args: MarkRequest): Promise<FuturesQuotedMark | null> => {
    const book = await input.readBook(args.marketId, args.authorisesSize ?? null);
    if (!book) return null;
    const observed = book.observedAt ?? null;
    if (observed == null) return null;
    const asOfMs = observed.getTime();
    if (!Number.isFinite(asOfMs)) return null;

    const mid = midFromBook(book.bestBid, book.bestAsk);
    if (mid != null) {
      return toQuotedMark({
        marketId: args.marketId,
        symbol: args.symbol,
        price: mid,
        quality: 'mid',
        asOfMs,
        ...(input.provenance ? { provenance: input.provenance } : {}),
      });
    }
    if (book.last != null) {
      return toQuotedMark({
        marketId: args.marketId,
        symbol: args.symbol,
        price: book.last,
        quality: 'last',
        asOfMs,
        ...(input.provenance ? { provenance: input.provenance } : {}),
      });
    }
    return null;
  };

  return {
    quote: (args) => quote(args),
    markPrice: markPriceFromQuote(quote, policy),
  };
}

function isPositiveDecimal(s: string): boolean {
  if (!/^\d+(\.\d+)?$/.test(s.trim())) return false;
  return /[1-9]/.test(s);
}
