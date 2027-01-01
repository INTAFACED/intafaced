/** Prices that lie close together: how far one is from now, and in which order their labels stand. */
import { abs, cmp, div, isZero, sub, toPixel } from './dec.ts';
import { percent, price } from './format.ts';
import type { Dec, Order } from '../plug.ts';

/** Nearer than this a share in tenths reads "0.0%" for every one of them. */
const CLOSE: Dec = '0.001';
/**
 * How far the price has to go from `now` to `to`: "4.2%", and close by in dollars, "$21", so that three orders there can be told apart. `step` is the
 * market's price step near `to`. Null: there is no price to count from.
 */
export function farTold(now: Dec, to: Dec, step: Dec): string | null {
  if (cmp(now, '0') <= 0) return null;
  const way = abs(sub(to, now)),
    share = div(way, now, 'half-up');
  if (cmp(share, CLOSE) < 0) return !isZero(way) && cmp(way, step) < 0 ? `<$${price(step, step)}` : `$${price(way, step)}`;
  return cmp(share, '1') >= 0 ? '>99%' : percent(share, { places: 1, plus: false });
}
/** The highest price stands highest, also where several of them share a pixel. */
export const highestFirst = <T extends { v: number }>(all: readonly T[]): T[] => [...all].sort((a, b) => b.v - a.v);
/** Only this much can still fill. Details and edits keep the original size alongside what filled. */
export const waitingSize = (o: Pick<Order, 'size' | 'filled'>): Dec =>
  typeof o.filled === 'string' ? sub(o.size, o.filled) : o.filled.remaining;
/** An entry that the exchange holds until the price breaks through. */
export const stopEntry = (o: Pick<Order, 'kind' | 'role' | 'closesOnly'>): boolean =>
  o.role === 'entry' && o.kind === 'stop' && !o.closesOnly;
/**
 * What a list calls an order, in the words of every other screen and never in the code's own. A stop that may open something is never called a stop loss,
 * also where nobody read its role: it protects nothing.
 */
export const orderType = (o: Pick<Order, 'kind' | 'role' | 'closesOnly'>): string =>
  stopEntry(o) || (o.kind === 'stop' && !o.role && !o.closesOnly)
    ? 'Stop entry'
    : o.kind === 'stop'
      ? 'Stop loss'
      : o.kind === 'target'
        ? 'Take profit'
        : o.kind === 'limit'
          ? 'Limit'
          : 'Market';
/** What the exchange does with a stop entry, the same words wherever one is set up. */
export const goesItself = (up: boolean): string =>
  `${up ? 'Buys once the mark price rises' : 'Sells once the mark price falls'} to the trigger. The exchange holds the order, also with the app closed.`;
/** Waiting orders in the order of their prices, the highest first, as they stand on the chart. One without a price comes last. */
export const dearestFirst = <T extends Pick<Order, 'price' | 'trigger'>>(all: readonly T[]): T[] =>
  [...all].sort((a, b) => cmp(b.trigger ?? b.price ?? '-1', a.trigger ?? a.price ?? '-1'));
/** Of many that wait, the `few` whose price is reached next, still in the order they came in. What waits for no price is always among them. */
export function nearestOf<T extends { at: Dec | null }>(all: readonly T[], now: Dec, few: number): T[] {
  const p = toPixel(now),
    way = (x: T): number => (x.at === null ? -1 : Math.abs(toPixel(x.at) - p)),
    kept = new Set([...all].sort((a, b) => way(a) - way(b)).slice(0, few));
  return all.filter((x) => kept.has(x));
}
/** A line on a chart with its name: `at` is where it stands, in pixels from above. */
export interface Named {
  at: number;
  kind: string;
  word: string;
}
/**
 * Which line carries a name, by its place in the list, for lines that already stand in the order of their prices. Orders of one side that are nearer to
 * each other than a name is `tall` share one, "3 sells", at the line in their middle: each still has its own price at the right. Fewer than `from` of
 * them keep their own, where there is room for that.
 */
export function namesOf(lines: readonly Named[], tall: number, from = 2): Map<number, string> {
  const out = new Map<number, string>();
  let run: number[] = [];
  const say = (): void => {
    const mid = run[Math.floor((run.length - 1) / 2)];
    if (mid !== undefined && run.length >= from) out.set(mid, `${run.length} ${lines[mid]!.kind}s`);
    else for (const i of run) out.set(i, lines[i]!.word);
    run = [];
  };
  lines.forEach((q, i) => {
    if (!q.word) return;
    const was = lines[run.at(-1) ?? -1];
    if (!was || was.kind !== q.kind || !['buy', 'sell'].includes(q.kind) || Math.abs(q.at - was.at) >= tall) say();
    run.push(i);
  });
  say();
  return out;
}

/** More lines than this in one place are a stack: their prices no longer all have room beside them. */
const STACK = 8;
/** A price beside a chart: where its line stands, in pixels from above, and whether it has to be read whatever else stands there. */
export interface Priced {
  at: number;
  v: number;
  kind: string;
  firm: boolean;
}
/**
 * Which lines carry their price at the right, by their place in the list, for lines that already stand in the order of their prices. A few that lie
 * close together make room for each other and all keep it. In a stack a price only stands at the height of its own line, or an axis with a hundred
 * orders would say a price where another one is: what has to be read stays, then come the orders nearest to `now`, and alerts last.
 */
export function pricedOf(lines: readonly Priced[], tall: number, now: number): Set<number> {
  const out = new Set<number>();
  let run: number[] = [];
  const say = (): void => {
    if (run.length <= STACK) for (const i of run) out.add(i);
    else {
      const kept = run.filter((i) => lines[i]!.firm),
        rank = (i: number): number => (lines[i]!.kind === 'alert' ? 1 : 0),
        far = (i: number): number => Math.abs(lines[i]!.v - now);
      for (const i of run.filter((i) => !lines[i]!.firm).sort((a, b) => rank(a) - rank(b) || far(a) - far(b)))
        if (kept.every((k) => Math.abs(lines[k]!.at - lines[i]!.at) >= tall)) kept.push(i);
      for (const i of kept) out.add(i);
    }
    run = [];
  };
  lines.forEach((q, i) => {
    if (run.length && Math.abs(q.at - lines[run.at(-1)!]!.at) >= tall) say();
    run.push(i);
  });
  say();
  return out;
}

/**
 * How far a chart of prices from `lo` to `hi` opens for lines beside it: on each side by at most six tenths of what the prices themselves need. It counts
 * from the prices alone, or each order of a long row would open it for the next one, until the candles are a flat line.
 */
export function opened(lo: number, hi: number, lines: readonly number[]): { lo: number; hi: number } {
  const far = (hi - lo || 1) * 0.6,
    held = lines.filter((v) => v > lo - far && v < hi + far);
  return { lo: held.reduce((a, v) => Math.min(a, v), lo), hi: held.reduce((a, v) => Math.max(a, v), hi) };
}
/**
 * Which lines without a price of their own are drawn, by their place in the list, for lines that stand from above to below: none nearer than `room` to the
 * one above it. Hundreds of them on the same few pixels would be a solid block over the candles.
 */
export function drawnOf(lines: readonly { at: number }[], written: ReadonlySet<number>, room: number): Set<number> {
  const out = new Set<number>();
  let above = -Infinity;
  lines.forEach((q, i) => {
    if (written.has(i)) above = q.at;
    else if (q.at - above >= room) {
      out.add(i);
      above = q.at;
    }
  });
  return out;
}
