import { counts } from '../counted.ts';
import type { Spot } from '../drawings.ts';
import { HOUR, tool } from './tool.ts';

const placed = (a: Spot): readonly Spot[] => [a, { t: a.t + HOUR, p: a.p }];
/** Worked out from the candles since the one it stands on (`anchors.ts`). */
export const vwap = tool({
  shape: 'vwap',
  name: 'VWAP from a candle',
  short: 'VWAP',
  spots: 1,
  icon: 'M5 20V4M5 16c5 0 5-7 9-7s4 3 7 2M5 16h.01',
  group: 'Measure',
  of: 'line',
  ink: 'lilac',
  alerts: true,
  timed: true,
  on: 'candle',
  counts: ([a]) => (a ? [a.t, Number.POSITIVE_INFINITY] : null),
  placed,
  // Its price is worked out, and nobody can take it where its first candle isn't on the chart.
  points: (d, s) => {
    const run = s.vwap(d);
    return [run && !run.before ? [s.at(run.start), s.y(run.mean[run.start] as number)] : [-1e4, -1e4]];
  },
  body: (px, py, _, near, d, s) => (counts()?.lineAt(d, s, px, py, near) ?? null) !== null,
  moves: (d, grip, from, to) => {
    const a = d.at[0];
    return a && { ...d, at: placed(grip === 'body' ? { t: a.t + to.t - from.t, p: a.p } : to) };
  },
  draw: ({ c, color, picked }, d, _, s) => counts()?.drawAnchored(c, d, s, { color, picked }),
});
