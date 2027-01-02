import { add, compare, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { breath, HOUR_MS, hourOf, joined, readHour, type Span } from './hour.js';

export const TAPE_SECONDS = [1, 5, 15, 30] as const;
export const MOST_TAPE_CANDLES = 1_500;
const AT_ONCE = 1_000;

export interface TapeAsk {
  readonly coin: string;
  readonly seconds: number;
  /** Of the candles that open in [from, to). */
  readonly fromMs: number;
  readonly toMs: number;
  /** Also how much was bought and sold at each price. */
  readonly byPrice?: boolean;
}

export interface TapeCandle {
  readonly openMs: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
  /** By those who took the price. Both together are the volume. */
  readonly bought: string;
  readonly sold: string;
  readonly trades: number;
  /** False: a part of its time is missing, and what is here is only what was heard. */
  readonly whole: boolean;
  /** The lowest price first. */
  readonly prices?: readonly { readonly price: string; readonly bought: string; readonly sold: string }[];
}

export interface TapeCandles {
  /** One for each time in which somebody traded. One that is missing was quiet, unless a gap lies over it. */
  readonly candles: readonly TapeCandle[];
  /** When not every trade was heard, also from the last one that was written down until now. */
  readonly gaps: readonly Span[];
}

export class TapeAskError extends Error {}

interface Cell {
  bought: Amount;
  sold: Amount;
}
interface Bar extends Cell {
  readonly openMs: number;
  readonly open: Amount;
  high: Amount;
  low: Amount;
  close: Amount;
  trades: number;
  readonly cells: Map<Amount, Cell>;
}

/** What of that time no span covers. */
function without(spans: readonly Span[], fromMs: number, toMs: number): Span[] {
  const out: Span[] = [];
  let at = fromMs;
  for (const [from, to] of joined(spans)) {
    if (from > at) out.push([at, Math.min(from, toMs)]);
    at = Math.max(at, to);
    if (at >= toMs) break;
  }
  if (at < toMs) out.push([at, toMs]);
  return out.filter(([from, to]) => to > from);
}

const take = (cell: Cell, size: Amount, isBuy: boolean): void => {
  if (isBuy) cell.bought = add(cell.bought, size);
  else cell.sold = add(cell.sold, size);
};

/** The candles of a few seconds of one market, out of the trades that were written down (`tape.ts`). */
export async function tapeCandles(dir: string, ask: TapeAsk, nowMs: number): Promise<TapeCandles> {
  const barMs = ask.seconds * 1_000;
  if (!TAPE_SECONDS.some((one) => one === ask.seconds)) throw new TapeAskError(`a candle has ${TAPE_SECONDS.join(', ')} seconds`);
  const fromMs = Math.floor(ask.fromMs / barMs) * barMs;
  const toMs = Math.ceil(ask.toMs / barMs) * barMs;
  if (!(toMs > fromMs) || (toMs - fromMs) / barMs > MOST_TAPE_CANDLES) throw new TapeAskError(`1 to ${MOST_TAPE_CANDLES} candles at once`);
  const bars = new Map<number, Bar>();
  const heard: Span[] = [];
  let taken = 0;
  for (let hour = hourOf(fromMs); hour < toMs; hour += HOUR_MS) {
    const one = await readHour(dir, hour, ask.coin);
    heard.push(...one.heard);
    for (const line of one.trades) {
      const [, time, px = '', sz = '', side] = line.split(',');
      const timeMs = Number(time);
      if (timeMs < fromMs || timeMs >= toMs) continue;
      if ((taken += 1) % AT_ONCE === 0) await breath();
      const [price, size] = [parseAmount(px), parseAmount(sz)];
      const openMs = Math.floor(timeMs / barMs) * barMs;
      let bar = bars.get(openMs);
      if (!bar) {
        bar = { openMs, open: price, high: price, low: price, close: price, bought: ZERO, sold: ZERO, trades: 0, cells: new Map() };
        bars.set(openMs, bar);
      }
      if (compare(price, bar.high) > 0) bar.high = price;
      if (compare(price, bar.low) < 0) bar.low = price;
      bar.close = price;
      bar.trades += 1;
      take(bar, size, side === 'B');
      if (!ask.byPrice) continue;
      const cell = bar.cells.get(price) ?? { bought: ZERO, sold: ZERO };
      take(cell, size, side === 'B');
      bar.cells.set(price, cell);
    }
  }
  const gaps = without(heard, fromMs, Math.min(toMs, nowMs));
  const candles = [...bars.values()]
    .sort((a, b) => a.openMs - b.openMs)
    .map((bar): TapeCandle => ({
      openMs: bar.openMs,
      open: formatAmount(bar.open),
      high: formatAmount(bar.high),
      low: formatAmount(bar.low),
      close: formatAmount(bar.close),
      volume: formatAmount(add(bar.bought, bar.sold)),
      bought: formatAmount(bar.bought),
      sold: formatAmount(bar.sold),
      trades: bar.trades,
      whole: bar.openMs + barMs <= nowMs && !gaps.some(([from, to]) => from < bar.openMs + barMs && to > bar.openMs),
      ...(ask.byPrice && {
        prices: [...bar.cells]
          .sort(([a], [b]) => compare(a, b))
          .map(([price, cell]) => ({ price: formatAmount(price), bought: formatAmount(cell.bought), sold: formatAmount(cell.sold) })),
      }),
    }));
  return { candles, gaps };
}
