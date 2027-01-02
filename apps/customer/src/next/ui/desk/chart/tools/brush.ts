import { strokeIn, strokeOn } from '../stroke.ts';
import { fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

export const brush = tool({
  shape: 'brush',
  name: 'Brush',
  spots: 2,
  icon: 'M3 17c3-9 6-9 7-4s3 5 5 0 3-7 6-6',
  group: 'Lines',
  of: 'line',
  hand: true,
  lined: true,
  timed: true,
  points: strokeOn,
  near: strokeIn,
  // It has no ends to pull: wherever it is taken, all of it comes along.
  end: false,
  body: (px, py, c, near) => c.some((a, i) => i > 0 && fromLine(px, py, c[i - 1] as P, a) < near),
  // All of it by the same step, or the whole prices at its two corners would bend it.
  moves: (d, _, from, to, snap) => {
    const a = d.at[0];
    if (!a) return undefined;
    const by = snap(a.p + to.p - from.p) - a.p;
    return { ...d, at: d.at.map(({ t, p }) => ({ t: t + to.t - from.t, p: Number((p + by).toPrecision(12)) })) };
  },
  draw: (w, _, c) => w.path(c),
  knobs: (c) => c.filter((_, i) => !i || i === c.length - 1),
});
