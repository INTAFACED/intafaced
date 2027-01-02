import { cmp } from '../../../../base/dec.ts';
import { lasts } from '../steps.ts';
import { fromLine, type P } from './geometry.ts';
import { share, span } from './say.ts';
import { tool } from './tool.ts';

/** A trend line that says how far it goes. */
export const info = tool({
  shape: 'info',
  name: 'Info line',
  spots: 2,
  icon: 'M4 20 15 9M17 3h4v6h-4zM3 21l1-1M15 9l1-1',
  group: 'Lines',
  desk: true,
  of: 'line',
  lined: true,
  alerts: true,
  body: (px, py, [a, b], near) => fromLine(px, py, a as P, b as P) < near,
  draw: ({ stroke, flag, exact, words, places, color, head, iv }, d, at, s) => {
    const [a, b] = at as [P, P],
      [first, second] = [d.at[0]!, d.at[1]!],
      [from, to] = [exact(first.p), exact(second.p)],
      n = Math.abs(places(first.t, second.t));
    stroke(a[0], a[1], b[0], b[1]);
    flag(
      `${share(from, to)}   ${words(Math.abs(second.p - first.p))}   ${n} ${n === 1 ? 'candle' : 'candles'}   ${span(second.t - first.t || lasts(iv))}`,
      b[0],
      Math.max(head + 12, Math.min(s.bottom - 12, b[1] + (cmp(to, from) >= 0 ? -18 : 18))),
      color,
    );
  },
});
