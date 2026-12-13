import type { OrderBook } from '@intafaced/exchange-contract/schemas';
import type { AsOf, VenueMarket, VenuePrint } from '../../venue-api';
import { formatAmount } from '../../../../shared/money';
import { priceStepOf } from '../perps/price-step';
import { scaled } from './order-math';
import type { FlowMarket, TapePrint } from './order-flow';

export function flowMarketOf(market: Pick<VenueMarket, 'symbol' | 'baseAsset' | 'quoteAsset' | 'tickSize' | 'lotSize'>): FlowMarket {
  return {
    symbol: market.symbol,
    base: market.baseAsset,
    quote: market.quoteAsset,
    tickSize: market.tickSize,
    lotSize: market.lotSize,
    open: true,
  };
}

export function shownMarketAt<M extends { tickSize: string; priceSignificantFigures?: number | null }>(market: M, price: string | null): M {
  const tickSize = priceStepOf(market, price);
  return tickSize === market.tickSize ? market : { ...market, tickSize };
}

interface VenueLevels {
  symbol: string;
  bids: readonly { price: string; amount: string }[];
  asks: readonly { price: string; amount: string }[];
}

export function venueBookAsOrderBook(read: Pick<AsOf<VenueLevels>, 'value' | 'asOf'>): OrderBook {
  const ms = Date.parse(read.asOf);
  const at = Number.isFinite(ms) && ms >= 0 ? ms : 0;
  return {
    symbol: read.value.symbol,
    bids: read.value.bids.map((l) => [l.price, l.amount] as [string, string]),
    asks: read.value.asks.map((l) => [l.price, l.amount] as [string, string]),
    timestamp: at,
    datetime: read.asOf,
    nonce: at,
  };
}

export function venuePrintsAsTape(prints: readonly VenuePrint[]): TapePrint[] {
  return prints.map((p) => ({
    id: p.tradeId,
    timestamp: Date.parse(p.tradedAt),
    side: p.takerSide,
    price: p.price,
    amount: p.amount,
  }));
}

const ONE = 10n ** 18n;
const ESTIMATE_STEP = 10n ** 14n;

export type VenueQueueEstimate =
  | { readonly kind: 'not_in_book' }
  | {
      readonly kind: 'ready';
      readonly levelTotal: string;
      readonly remaining: string;
      readonly sizeAheadAtMost: string;
      readonly chance:
        | { readonly kind: 'unset' }
        | {
            readonly kind: 'estimate';
            readonly ratio: string;
            readonly windowSeconds: number;
            readonly windowStartMs: number;
            readonly tradedThrough: string;
            readonly sizeToFill: string;
            readonly complete: boolean;
          };
    };

export function venueQueueEstimate(input: {
  side: 'buy' | 'sell';
  price: string;
  remaining: string;
  book: Pick<OrderBook, 'bids' | 'asks'>;
  prints: readonly TapePrint[];
  tapeAsOfMs: number;
  windowSeconds: number | null;
  printsComplete: boolean;
}): VenueQueueEstimate {
  const price = scaled(input.price);
  const remaining = scaled(input.remaining);
  if (price === null || remaining === null || remaining <= 0n) return { kind: 'not_in_book' };
  const levels = (input.side === 'buy' ? input.book.bids : input.book.asks) as readonly (readonly [string, string])[];
  const level = levels.find(([p]) => scaled(p) === price);
  const total = level ? scaled(level[1]) : null;
  if (total === null) return { kind: 'not_in_book' };
  const ahead = total > remaining ? total - remaining : 0n;
  const base = {
    kind: 'ready' as const,
    levelTotal: formatAmount(total),
    remaining: formatAmount(remaining),
    sizeAheadAtMost: formatAmount(ahead),
  };
  const window = input.windowSeconds;
  if (window === null || !Number.isInteger(window) || window <= 0) return { ...base, chance: { kind: 'unset' } };
  const windowStartMs = input.tapeAsOfMs - window * 1000;
  const other = input.side === 'buy' ? 'sell' : 'buy';
  let traded = 0n;
  for (const p of input.prints) {
    if (p.side !== other || !(p.timestamp >= windowStartMs && p.timestamp <= input.tapeAsOfMs)) continue;
    const at = scaled(p.price);
    const amount = scaled(p.amount);
    if (at === null || amount === null || amount <= 0n) continue;
    if (input.side === 'buy' ? at <= price : at >= price) traded += amount;
  }
  const toFill = ahead + remaining;
  const ratio = traded >= toFill ? ONE : (traded * ONE) / toFill;
  return {
    ...base,
    chance: {
      kind: 'estimate',
      ratio: formatAmount((ratio / ESTIMATE_STEP) * ESTIMATE_STEP),
      windowSeconds: window,
      windowStartMs,
      tradedThrough: formatAmount(traded),
      sizeToFill: formatAmount(toFill),
      complete: input.printsComplete,
    },
  };
}

export function printsReach(prints: readonly TapePrint[], asked: number, sinceMs: number): boolean {
  if (prints.length < asked) return true;
  return prints.some((p) => p.timestamp < sinceMs);
}
