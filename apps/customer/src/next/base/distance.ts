/** Prices that lie close together: how far one is from now, and in which order their labels stand. */
import { abs, cmp, div, isZero, sub } from './dec.ts';
import { percent, price } from './format.ts';
import type { Dec } from '../plug.ts';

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
