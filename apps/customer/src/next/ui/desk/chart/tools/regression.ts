import { thin } from '../../look/chart.ts';
import type { Drawing } from '../drawings.ts';
import { fromLine, type P, type Paper } from './geometry.ts';
import { tool } from './tool.ts';

/** So many standard deviations on each side. */
const WIDE = 2;
const line = (d: Drawing, s: Paper, above: number): readonly [P, P] | null => {
  const fit = s.fit(d);
  return (
    fit && [
      [s.at(fit.from), s.y(fit.at(fit.from, above))],
      [s.at(fit.to), s.y(fit.at(fit.to, above))],
    ]
  );
};
/** The line that lies closest to the closes between two candles, and how far they stray. */
export const regression = tool({
  shape: 'regression',
  name: 'Regression trend',
  short: 'Regression',
  spots: 2,
  icon: 'M3 15 21 5M3 20l18-10M3 10 17 2',
  group: 'Lines',
  of: 'line',
  on: 'candle',
  counts: ([a, b]) => (a && b ? [Math.min(a.t, b.t), Math.max(a.t, b.t)] : null),
  lined: true,
  timed: true,
  points: (d, s) => {
    const its = line(d, s, 0),
      spots = d.at.map((a): P => [s.x(a.t), s.y(a.p)]);
    // Pulled from right to left the hand still holds the end it holds.
    return its ? ((spots[0]?.[0] ?? 0) <= (spots[1]?.[0] ?? 0) ? [...its] : [its[1], its[0]]) : spots;
  },
  body: (px, py, [a, b], near, d, s) =>
    fromLine(px, py, a as P, b as P) < near ||
    [WIDE, -WIDE].some((above) => {
      const its = line(d, s, above);
      return !!its && fromLine(px, py, ...its) < near;
    }),
  draw: ({ c, color, stroke, tell, width }, d, at, s) => {
    const [a, b] = at as [P, P],
      fit = s.fit(d),
      [over, under] = [line(d, s, WIDE), line(d, s, -WIDE)];
    // Until its candles are here it is only where it was set.
    if (!fit || !over || !under) return stroke(a[0], a[1], b[0], b[1], thin(color, 0.5), [3, 4]);
    c.fillStyle = thin(color, 0.06);
    c.beginPath();
    c.moveTo(...over[0]);
    c.lineTo(...over[1]);
    c.lineTo(...under[1]);
    c.lineTo(...under[0]);
    c.fill();
    for (const [one, two] of [over, under]) stroke(one[0], one[1], two[0], two[1], thin(color, 0.75));
    stroke(a[0], a[1], b[0], b[1], color, [4, 4]);
    const text = `R² ${fit.explains.toFixed(2)}`;
    tell(text, Math.min(s.right - 6 - width(text), under[1][0] + 6), under[1][1]);
  },
});
