/**
 * The average price paid since a candle somebody picked, by volume, and how far trades lie from it. The chart draws it and an alert follows it, both from
 * here. A candle counts whole, with the middle of its high, low and close, as everywhere a chart says VWAP.
 */
import type { Columns, Line, Study } from './studies.js';

/** The candle that holds this moment, or the next one where nothing was traded then. -1: these candles begin later or end before it, so nobody can say. */
export function startOf({ n, t }: Pick<Columns, 'n' | 't'>, from: number): number {
  const first = t[0];
  if (first === undefined || !(first <= from)) return -1;
  let lo = 0,
    hi = n - 1,
    step = Number.POSITIVE_INFINITY;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((t[mid] ?? Number.NaN) <= from) lo = mid;
    else hi = mid - 1;
  }
  if (t[lo] === from) return lo;
  for (let i = 1; i < n; i++) step = Math.min(step, (t[i] ?? Number.NaN) - (t[i - 1] ?? Number.NaN));
  if (from < (t[lo] ?? Number.NaN) + step) return lo;
  return lo + 1 < n ? lo + 1 : -1;
}

/** What was already traded before the first of the candles: the sum goes on from there. */
export interface Before {
  readonly volume: number;
  readonly mean: number;
  readonly spread: number;
}
export interface Anchored {
  /** NaN before the start, and until something was traded. */
  readonly mean: Line;
  /** One standard deviation, by volume. */
  readonly deviation: Line;
  readonly after: Before;
}
/** From the candle at `start` on. The sums are kept as a mean and what strays from it, so that a small spread around a large price isn't lost in rounding. */
export function anchored({ n, h, l, c, v }: Columns, start: number, before: Before = { volume: 0, mean: 0, spread: 0 }): Anchored {
  const mean = new Float64Array(n).fill(Number.NaN),
    deviation = new Float64Array(n).fill(Number.NaN);
  let { volume, mean: m, spread } = before;
  for (let i = Math.max(0, start); i < n && start >= 0; i++) {
    const w = v[i] ?? 0,
      p = ((h[i] ?? Number.NaN) + (l[i] ?? Number.NaN) + (c[i] ?? Number.NaN)) / 3;
    if (w > 0 && p === p) {
      volume += w;
      const far = p - m;
      m += (far * w) / volume;
      spread += w * far * (p - m);
    }
    if (!volume) continue;
    mean[i] = m;
    deviation[i] = Math.sqrt(Math.max(0, spread) / volume);
  }
  return { mean, deviation, after: { volume, mean: m, spread } };
}

/** It isn't in the list of studies: it needs a candle, which somebody presses on a chart. */
export const ANCHORED_VWAP: Study = {
  id: 'avwap',
  name: 'Anchored VWAP',
  short: 'VWAP',
  on: 'price',
  inputs: [
    { name: 'From', first: 0, min: 0, max: 8.64e15, moment: true },
    { name: 'Deviations', first: 1, min: 0.1, max: 5, step: 0.5 },
  ],
  traces: [
    { name: 'VWAP', ink: 'lilac' },
    { name: 'Upper band', ink: 'lilac' },
    { name: 'Lower band', ink: 'lilac' },
  ],
  run: (c, [from = Number.NaN, far = Number.NaN]) => {
    const { mean, deviation } = anchored(c, startOf(c, from));
    return [mean, mean.map((m, i) => m + far * (deviation[i] ?? Number.NaN)), mean.map((m, i) => m - far * (deviation[i] ?? Number.NaN))];
  },
};
