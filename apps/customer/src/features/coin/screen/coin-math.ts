import { add, classifyRefusal, dec, decOrNull, ratio, roundScaled, str, sub, times, toFixedString } from './deps';
import type { Candle, Decimal, Holding, Loadable, MarketRow, TickerRow } from './deps';

export type Direction = 'up' | 'down' | 'flat';

export interface Move {
  base: Decimal;
  price: Decimal;
  change: Decimal;
  changeRatio: Decimal | null;
  direction: Direction;
}

function moveBetween(base: Decimal | null, price: Decimal | null): Move | null {
  const from = dec(base);
  const to = dec(price);
  if (base === null || price === null || from === null || to === null) return null;
  const diff = sub(to, from);
  return {
    base,
    price,
    change: decOrNull(diff) as Decimal,
    changeRatio: decOrNull(ratio(diff, from)),
    direction: diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat',
  };
}

/** The line draws the closes of the intervals that had a trade; one without a trade has no price of its own. */
export const lineStart = (candles: readonly Candle[]): Candle | null => candles.find((c) => !c.filled) ?? null;

/** From the first price of the line to its last one, or to the point `at` on it. */
export function lineMove(candles: readonly Candle[], at?: Candle): Move | null {
  const last = at ?? candles.findLast((c) => !c.filled);
  return last === undefined || last.filled ? null : moveBetween(lineStart(candles)?.c ?? null, last.c);
}

export function tickerMove(ticker: TickerRow | null): Move | null {
  return ticker && moveBetween(ticker.open24h, ticker.last);
}

/** The one change of a span, for the top of the page and for the span's button. Only a day without a line takes the market's own day. */
export function spanMove(
  candles: Loadable<Candle[]>,
  rangeId: string,
  ticker: TickerRow | null,
): { move: Move | null; from: 'line' | 'ticker' } {
  const line = candles.status === 'ready' ? lineMove(candles.data) : null;
  if (line !== null || rangeId !== '1D' || candles.status === 'empty') return { move: line, from: 'line' };
  return { move: tickerMove(ticker), from: 'ticker' };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function dayHighLow(candles: readonly Candle[], nowMs: number): { high: Decimal; low: Decimal } | null {
  let high: { at: bigint; text: Decimal } | null = null;
  let low: { at: bigint; text: Decimal } | null = null;
  for (const candle of candles) {
    if (candle.t < nowMs - DAY_MS || candle.filled) continue;
    const h = dec(candle.h);
    const l = dec(candle.l);
    if (h !== null && (high === null || h > high.at)) high = { at: h, text: candle.h };
    if (l !== null && (low === null || l < low.at)) low = { at: l, text: candle.l };
  }
  return high && low ? { high: high.text, low: low.text } : null;
}

export function startsLate(first: Candle | null, stepMs: number, spanMs: number, nowMs: number): boolean {
  if (!first) return false;
  const wanted = Math.floor(nowMs / stepMs) * stepMs - spanMs + stepMs;
  return first.t > wanted + stepMs;
}

function isUnpricedMarket(ticker: Loadable<unknown>): boolean {
  if (ticker.status !== 'refused') return false;
  const kind = classifyRefusal(ticker.code);
  return kind === 'noBook' || kind === 'notFound';
}

function pickQuote(quotes: readonly string[], priced: readonly string[], chosen: string | null): string | null {
  const wanted = chosen !== null && quotes.includes(chosen) ? chosen : null;
  if (priced.length) return wanted !== null && priced.includes(wanted) ? wanted : priced[0]!;
  return wanted ?? quotes[0] ?? null;
}

const COIN_QUOTES = ['USDT', 'USDC'] as const;

export function coinMarkets(
  asset: string,
  stable: boolean,
  spot: readonly MarketRow[],
  perpetuals: readonly MarketRow[],
): { spot: MarketRow[]; perpetual: MarketRow | null } {
  if (stable) return { spot: [], perpetual: null };
  const own = spot.filter((m) => m.orderable && m.base === asset);
  return {
    spot: COIN_QUOTES.flatMap((q) => {
      const first = own.find((m) => m.quote === q);
      return first ? [first] : [];
    }),
    perpetual: perpetuals.find((m) => m.orderable && m.base === asset) ?? null,
  };
}

export function pickMarket(
  markets: { spot: readonly MarketRow[]; perpetual: MarketRow | null },
  states: Readonly<Record<string, Loadable<unknown>>>,
  chosen: string | null,
): { market: MarketRow | null; priced: string[]; quote: string | null } {
  const pricedOf = (m: MarketRow) => {
    const state = states[m.symbol] ?? { status: 'loading' };
    return state.status !== 'empty' && !isUnpricedMarket(state);
  };
  const quotes = markets.spot.map((m) => m.quote);
  const priced = markets.spot.filter(pricedOf).map((m) => m.quote);
  const quote = pickQuote(quotes, priced, chosen);
  const spot = priced.length && quote ? (markets.spot.find((m) => m.quote === quote) ?? null) : null;
  if (spot) return { market: spot, priced, quote };
  const perpetual = markets.perpetual && pricedOf(markets.perpetual) ? markets.perpetual : null;
  return { market: perpetual, priced, quote };
}

export interface VenueHeld {
  total: Decimal;
  free: Decimal;
}

export function heldEverywhere(asset: string, ledger: Holding | null, venue: VenueHeld | null, priceUsd: Decimal | null): Holding | null {
  const total = dec(venue?.total ?? null);
  const free = dec(venue?.free ?? null);
  if (total === null || free === null || total <= 0n) return ledger;
  const sum = (own: Decimal | undefined, extra: bigint) => str(add(dec(own ?? null) ?? 0n, extra));
  const price = ledger?.priceUsd ?? priceUsd;
  const all = add(dec(ledger?.total ?? null) ?? 0n, total);
  const priced = dec(price ?? null);
  return {
    asset,
    class: 'crypto',
    total: str(all),
    available: sum(ledger?.available, free),
    inOrders: sum(ledger?.inOrders, sub(total, free)),
    usdValue: priced === null ? null : str(times(all, priced)),
    usdChange24h: null,
    share: null,
    priceSymbol: ledger?.priceSymbol ?? null,
    priceUsd: price ?? null,
  };
}

export interface Position {
  quantity: Decimal;
  averagePrice: Decimal | null;
  costBasis: Decimal | null;
  result: Decimal | null;
}

const cents = (value: bigint): Decimal => toFixedString(roundScaled(value, 2, 'half-up'), 2);

export function positionOf(row: { openQty: Decimal; openCostUsd: Decimal | null }, priceUsd: Decimal | null): Position | null {
  const quantity = dec(row.openQty);
  if (quantity === null || quantity <= 0n) return null;
  const cost = dec(row.openCostUsd);
  const price = dec(priceUsd);
  const average = cost === null ? null : ratio(cost, quantity);
  const result = cost === null || price === null ? null : sub(times(quantity, price), cost);
  return {
    quantity: row.openQty,
    averagePrice: average === null ? null : cents(average),
    costBasis: cost === null ? null : cents(cost),
    result: result === null ? null : cents(result),
  };
}
