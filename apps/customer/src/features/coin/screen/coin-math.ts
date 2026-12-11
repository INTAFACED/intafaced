import { classifyRefusal, partialWindowStart, dec, decOrNull, fractionDigits, ratio, roundScaled, sub, times, toFixedString } from './deps';
import type { Candle, Decimal, Loadable, MarketRow, TickerRow } from './deps';

export type Direction = 'up' | 'down' | 'flat';

export interface Move {
  base: Decimal;
  price: Decimal;
  change: Decimal;
  changeRatio: Decimal | null;
  direction: Direction;
}

export function moveSince(candles: readonly Candle[], price: Decimal | null): Move | null {
  const base = candles[0]?.o;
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

export function heroPrice(price: Decimal | null, tickSize: Decimal | null): { value: string | null; decimals: number } {
  const parsed = dec(price);
  const decimals = fractionDigits(tickSize) ?? 2;
  if (parsed === null) return { value: null, decimals };
  return { value: toFixedString(roundScaled(parsed, decimals), decimals), decimals };
}

export interface Extreme {
  index: number;
  price: Decimal;
}

export function highLow(candles: readonly Candle[]): { high: Extreme; low: Extreme } | null {
  let high: { index: number; value: bigint } | null = null;
  let low: { index: number; value: bigint } | null = null;
  candles.forEach((candle, index) => {
    const value = dec(candle.c);
    if (value === null) return;
    if (!high || value > high.value) high = { index, value };
    if (!low || value < low.value) low = { index, value };
  });
  const top = high as { index: number; value: bigint } | null;
  const bottom = low as { index: number; value: bigint } | null;
  if (!top || !bottom || top.value === bottom.value) return null;
  return {
    high: { index: top.index, price: candles[top.index]!.c },
    low: { index: bottom.index, price: candles[bottom.index]!.c },
  };
}

export function startsLate(candles: readonly Candle[], stepMs: number, spanMs: number, nowMs: number): boolean {
  const first = candles[0];
  if (!first) return false;
  const wanted = Math.floor(nowMs / stepMs) * stepMs - spanMs + stepMs;
  return first.t > wanted + stepMs;
}

export function isUnpricedMarket(ticker: Loadable<unknown>): boolean {
  if (ticker.status !== 'refused') return false;
  const kind = classifyRefusal(ticker.code);
  return kind === 'noBook' || kind === 'notFound';
}

export function fallbackSince(candlesMissing: boolean, rangeId: string, ticker: TickerRow | null, nowMs: number): number | null {
  return candlesMissing && rangeId === '1D' && ticker ? partialWindowStart(ticker, nowMs) : null;
}

export function pickQuote(quotes: readonly string[], priced: readonly string[], chosen: string | null): string | null {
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
    spot: COIN_QUOTES.flatMap((q) => own.filter((m) => m.quote === q).slice(0, 1)),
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
