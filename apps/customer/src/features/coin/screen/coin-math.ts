import { add, classifyRefusal, partialWindowStart, dec, decOrNull, ratio, roundScaled, str, sub, times, toFixedString } from './deps';
import type { Candle, Decimal, Holding, Loadable, MarketRow, TickerRow } from './deps';

export type Direction = 'up' | 'down' | 'flat';

export interface Move {
  base: Decimal;
  price: Decimal;
  change: Decimal;
  changeRatio: Decimal | null;
  direction: Direction;
}

/** The candles from the first one that traded: the chart's line starts at its close. */
export function drawnFrom(candles: readonly Candle[]): readonly Candle[] {
  const first = candles.findIndex((candle) => !candle.filled);
  return first < 0 ? [] : candles.slice(first);
}

export function moveSince(candles: readonly Candle[], price: Decimal | null): Move | null {
  const base = drawnFrom(candles)[0]?.c;
  const from = dec(base);
  const to = dec(price);
  if (base === undefined || from === null || to === null) return null;
  const diff = sub(to, from);
  return {
    base,
    price: price as Decimal,
    change: decOrNull(diff) as Decimal,
    changeRatio: decOrNull(ratio(diff, from)),
    direction: diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat',
  };
}

export function tickerMove(ticker: TickerRow | null): Move | null {
  if (!ticker) return null;
  const from = dec(ticker.open24h);
  const to = dec(ticker.last);
  if (from === null || to === null || ticker.open24h === null || ticker.last === null) return null;
  const diff = sub(to, from);
  return {
    base: ticker.open24h,
    price: ticker.last,
    change: decOrNull(diff) as Decimal,
    changeRatio: decOrNull(ratio(diff, from)),
    direction: diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat',
  };
}

/** The change over a span, for the figure at the top and the one on its button: from the first price of the line to its last. The price now can be the mark, which isn't on the line. */
export function rangeMove(
  candles: Loadable<Candle[]>,
  rangeId: string,
  ticker: TickerRow | null,
): { move: Move | null; fromTicker: boolean } {
  const drawn = candles.status === 'ready' ? drawnFrom(candles.data) : [];
  const last = drawn.findLast((candle) => !candle.filled);
  if (last) return { move: moveSince(drawn, last.c), fromTicker: false };
  const move = rangeId === '1D' && candles.status !== 'empty' ? tickerMove(ticker) : null;
  return { move, fromTicker: move !== null };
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

export function startsLate(candles: readonly Candle[], stepMs: number, spanMs: number, nowMs: number): boolean {
  const first = candles[0];
  if (!first) return false;
  const wanted = Math.floor(nowMs / stepMs) * stepMs - spanMs + stepMs;
  return first.t > wanted + stepMs;
}

function isUnpricedMarket(ticker: Loadable<unknown>): boolean {
  if (ticker.status !== 'refused') return false;
  const kind = classifyRefusal(ticker.code);
  return kind === 'noBook' || kind === 'notFound';
}

export function fallbackSince(candlesMissing: boolean, rangeId: string, ticker: TickerRow | null, nowMs: number): number | null {
  return candlesMissing && rangeId === '1D' && ticker ? partialWindowStart(ticker, nowMs) : null;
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
