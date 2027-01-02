/** The straight line that lies closest to the closes between two candles, and how far they stray from it. */
import type { Candle, Time } from '../../../plug.ts';
import { type Interval, isHole, opens } from './steps.ts';

export interface Fit {
  /** The places of the chart where it begins and where it ends. */
  readonly from: number;
  readonly to: number;
  /** Its price at a place, so many standard deviations above it. */
  at(place: number, above: number): number;
  /** How much of the way of the closes the line explains, from 0 to 1. */
  readonly explains: number;
}
/** Null: the candles don't reach back to its start, or there are fewer than three. On a log scale it is worked out there, so that it is straight there too. */
export function fitOf(list: readonly Candle[], iv: Interval, a: Time, b: Time, log: boolean, hidden: (c: Candle) => boolean): Fit | null {
  const [start, end] = [opens(Math.min(a, b), iv), opens(Math.max(a, b), iv)];
  if (!list[0] || list[0].t > start) return null;
  const its: [place: number, value: number][] = [];
  for (let i = list.length - 1; i >= 0 && list[i]!.t >= start; i--) {
    const c = list[i]!;
    if (c.t <= end && !isHole(c) && !hidden(c)) its.push([i, log ? Math.log(c.c) : c.c]);
  }
  const n = its.length;
  if (n < 3) return null;
  let [across, up] = [0, 0];
  for (const [x, y] of its) {
    across += x / n;
    up += y / n;
  }
  let [xx, xy, yy] = [0, 0, 0];
  for (const [x, y] of its) {
    xx += (x - across) ** 2;
    xy += (x - across) * (y - up);
    yy += (y - up) ** 2;
  }
  const steep = xy / xx,
    strays = Math.sqrt(Math.max(0, yy - steep * xy) / n);
  return {
    from: its[n - 1]![0],
    to: its[0]![0],
    at: (place, above) => {
      const v = up + steep * (place - across) + above * strays;
      return log ? Math.exp(v) : v;
    },
    explains: yy ? Math.min(1, (steep * xy) / yy) : 1,
  };
}
