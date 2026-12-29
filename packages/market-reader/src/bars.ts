import { add, compare, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { RealCandle, RealTrade } from './types.js';

export const DAY_MS = 86_400_000;

/** The first moment of the bar that holds a time. Null when it can't be known. */
export type OpenOf = (timeMs: number) => number | null;

/**
 * External: a bar of up to a day starts at a whole multiple of its length. One of three days or a week starts a whole number of
 * bars from any other, so it needs one that is known. A month has no fixed length, so nothing here can start one.
 */
export function openOfBars(barMs: number, known: number | undefined): OpenOf {
  if (barMs <= DAY_MS) return (timeMs) => Math.floor(timeMs / barMs) * barMs;
  if (known === undefined || barMs > 7 * DAY_MS) return () => null;
  return (timeMs) => known + Math.floor((timeMs - known) / barMs) * barMs;
}

interface ParsedBar {
  readonly high: Amount;
  readonly low: Amount;
  readonly volume: Amount;
}
const parsedBars = new WeakMap<RealCandle, ParsedBar>();

/**
 * Mutable accumulator for the single currently-open tail bar of a `RealCandle[]` array.
 * Defers `formatAmount(volume)` and object allocation until the bar rolls over or `materializeTail(rows)` is called.
 */
export interface OpenTail {
  openMs: number;
  open: string;
  high: string;
  low: string;
  close: string;
  highAmt: Amount;
  lowAmt: Amount;
  volAmt: Amount;
  index: number;
  dirty: boolean;
}
const openTails = new WeakMap<RealCandle[], OpenTail>();

/** Flushes a direct `OpenTail` into `rows[rows.length - 1]` without any WeakMap lookup. */
export function materializeOpenTail(rows: RealCandle[], tail: OpenTail | null): void {
  if (!tail || !tail.dirty) return;
  if (tail.index === rows.length - 1 && rows[tail.index]?.openMs === tail.openMs) {
    const bar: RealCandle = {
      openMs: tail.openMs,
      open: tail.open,
      high: tail.high,
      low: tail.low,
      close: tail.close,
      volume: formatAmount(tail.volAmt),
    };
    parsedBars.set(bar, { high: tail.highAmt, low: tail.lowAmt, volume: tail.volAmt });
    rows[tail.index] = bar;
  }
  tail.dirty = false;
}

/** Flushes any deferred open-bar updates into `rows[rows.length - 1]` as an immutable `RealCandle`. */
export function materializeTail(rows: RealCandle[]): void {
  materializeOpenTail(rows, openTails.get(rows) ?? null);
}

function parsedOf(bar: RealCandle): ParsedBar {
  let p = parsedBars.get(bar);
  if (!p) {
    p = { high: parseAmount(bar.high), low: parseAmount(bar.low), volume: parseAmount(bar.volume) };
    parsedBars.set(bar, p);
  }
  return p;
}

const isEmpty = (bar: RealCandle): boolean => parsedOf(bar).volume === ZERO;

/** External: a bar in which nobody traded stands at the last price, and the exchange lists it once a later trade follows it. */
function open(rows: RealCandle[], bar: RealCandle, barMs: number): void {
  const last = rows.at(-1);
  if (last)
    for (let openMs = last.openMs + barMs; openMs < bar.openMs; openMs += barMs)
      rows.push({ openMs, open: last.close, high: last.close, low: last.close, close: last.close, volume: '0.0' });
  rows.push(bar);
}

/**
 * External: the exchange's longer bars are exactly its shorter ones joined, leaving out those in which nobody traded: 82 of 82
 * bars in its recorded answers, compared on 24 Dec 2026.
 */
export function joinBars(parts: readonly RealCandle[], barMs: number, openOf: OpenOf): RealCandle[] {
  const rows: RealCandle[] = [];
  for (const part of parts) {
    const openMs = openOf(part.openMs);
    if (openMs === null) return [];
    const last = rows.at(-1);
    if (last?.openMs !== openMs) open(rows, { ...part, openMs }, barMs);
    else if (isEmpty(last)) rows[rows.length - 1] = { ...part, openMs };
    else if (!isEmpty(part)) {
      const lp = parsedOf(last);
      const pp = parsedOf(part);
      const highAmt = compare(pp.high, lp.high) > 0 ? pp.high : lp.high;
      const lowAmt = compare(pp.low, lp.low) < 0 ? pp.low : lp.low;
      const volAmt = add(lp.volume, pp.volume);
      const next: RealCandle = {
        openMs,
        open: last.open,
        high: highAmt === pp.high ? part.high : last.high,
        low: lowAmt === pp.low ? part.low : last.low,
        close: part.close,
        volume: formatAmount(volAmt),
      };
      parsedBars.set(next, { high: highAmt, low: lowAmt, volume: volAmt });
      rows[rows.length - 1] = next;
    }
  }
  return rows;
}

export interface TailHolder {
  rows: RealCandle[];
  readonly barMs: number;
  readonly openOf: OpenOf;
  tail: OpenTail | null;
}

/** Allocation-free live-trade bar update mutating `holder.tail` in place with pre-parsed amounts. */
export function growBarsTail(
  holder: TailHolder,
  trade: RealTrade,
  step: { readonly counts: boolean; readonly price: Amount; readonly size: Amount },
): void {
  const { rows, barMs, openOf, tail } = holder;
  const { counts, price, size } = step;
  const len = rows.length;
  const openMs = openOf(trade.timeMs);
  if (openMs === null) return;
  if (tail !== null && tail.index === len - 1 && tail.openMs === openMs && tail.volAmt > ZERO) {
    if (price > tail.highAmt) {
      tail.highAmt = price;
      tail.high = trade.px;
    }
    if (price < tail.lowAmt) {
      tail.lowAmt = price;
      tail.low = trade.px;
    }
    tail.close = trade.px;
    if (counts) tail.volAmt = add(tail.volAmt, size);
    tail.dirty = true;
    return;
  }
  if (tail !== null && tail.dirty) materializeOpenTail(rows, tail);
  const last = len > 0 ? rows[len - 1] : undefined;
  if (last && openMs < last.openMs) return;
  if (last?.openMs !== openMs || isEmpty(last)) {
    if (last?.openMs === openMs) rows.pop();
    const px = trade.px;
    const sz = trade.sz;
    const next: RealCandle = { openMs, open: px, high: px, low: px, close: px, volume: sz };
    parsedBars.set(next, { high: price, low: price, volume: size });
    open(rows, next, barMs);
    holder.tail = {
      openMs,
      open: px,
      high: px,
      low: px,
      close: px,
      highAmt: price,
      lowAmt: price,
      volAmt: size,
      index: rows.length - 1,
      dirty: false,
    };
    return;
  }
  const lp = parsedOf(last);
  const higher = price > lp.high;
  const lower = price < lp.low;
  const px = trade.px;
  holder.tail = {
    openMs: last.openMs,
    open: last.open,
    high: higher ? px : last.high,
    low: lower ? px : last.low,
    close: px,
    highAmt: higher ? price : lp.high,
    lowAmt: lower ? price : lp.low,
    volAmt: counts ? add(lp.volume, size) : lp.volume,
    index: len - 1,
    dirty: true,
  };
}

/** Brings one new trade into a chart's newest bars. A trade that may already be in the volume moves the price only. */
export function growBars(
  rows: RealCandle[],
  { timeMs, px, sz }: RealTrade,
  {
    barMs,
    openOf,
    counts,
    parsed,
    defer,
  }: {
    readonly barMs: number;
    readonly openOf: OpenOf;
    readonly counts: boolean;
    readonly parsed?: { readonly price: Amount; readonly size: Amount };
    readonly defer?: boolean;
  },
): void {
  const len = rows.length;
  const openMs = openOf(timeMs);
  if (openMs === null) return;
  const tail = defer ? openTails.get(rows) : undefined;
  if (tail && tail.index === len - 1 && tail.openMs === openMs && tail.volAmt > ZERO) {
    const price = parsed ? parsed.price : parseAmount(px);
    if (price > tail.highAmt) {
      tail.highAmt = price;
      tail.high = px;
    }
    if (price < tail.lowAmt) {
      tail.lowAmt = price;
      tail.low = px;
    }
    tail.close = px;
    if (counts) tail.volAmt = add(tail.volAmt, parsed ? parsed.size : parseAmount(sz));
    tail.dirty = true;
    return;
  }
  if (tail && tail.dirty) materializeTail(rows);
  const last = len > 0 ? rows[len - 1] : undefined;
  if (last && openMs < last.openMs) return;
  const price = parsed ? parsed.price : parseAmount(px);
  const size = parsed ? parsed.size : parseAmount(sz);
  if (last?.openMs !== openMs || isEmpty(last)) {
    // The first trade opens a bar, also one that was listed as empty at the price before.
    if (last?.openMs === openMs) rows.pop();
    const next: RealCandle = { openMs, open: px, high: px, low: px, close: px, volume: sz };
    parsedBars.set(next, { high: price, low: price, volume: size });
    open(rows, next, barMs);
    if (defer) {
      openTails.set(rows, {
        openMs,
        open: px,
        high: px,
        low: px,
        close: px,
        highAmt: price,
        lowAmt: price,
        volAmt: size,
        index: rows.length - 1,
        dirty: false,
      });
    }
    return;
  }
  const lp = parsedOf(last);
  const higher = price > lp.high;
  const lower = price < lp.low;
  const nextHigh = higher ? px : last.high;
  const nextLow = lower ? px : last.low;
  const nextHighAmt = higher ? price : lp.high;
  const nextLowAmt = lower ? price : lp.low;
  const nextVol = counts ? add(lp.volume, size) : lp.volume;
  if (defer) {
    openTails.set(rows, {
      openMs: last.openMs,
      open: last.open,
      high: nextHigh,
      low: nextLow,
      close: px,
      highAmt: nextHighAmt,
      lowAmt: nextLowAmt,
      volAmt: nextVol,
      index: len - 1,
      dirty: true,
    });
    return;
  }
  const next: RealCandle = {
    ...last,
    high: nextHigh,
    low: nextLow,
    close: px,
    volume: counts ? formatAmount(nextVol) : last.volume,
  };
  parsedBars.set(next, { high: nextHighAmt, low: nextLowAmt, volume: nextVol });
  rows[len - 1] = next;
}
