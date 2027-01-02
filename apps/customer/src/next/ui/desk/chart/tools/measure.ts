import { cmp } from '../../../../base/dec.ts';
import { plotInk as ink, thin } from '../../look/chart.ts';
import { lasts } from '../steps.ts';
import { inside, type P } from './geometry.ts';
import { share, span } from './say.ts';
import { tool } from './tool.ts';

export const measure = tool({
  shape: 'measure',
  name: 'Measure',
  spots: 2,
  icon: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
  group: 'Measure',
  body: (px, py, [a, b], near) => inside(px, py, a as P, b as P, near),
  draw: ({ c, stroke, flag, exact, words, places, iv }, d, at, s) => {
    const [a, b] = at as [P, P],
      [first, second] = [d.at[0]!, d.at[1]!],
      from = exact(first.p),
      to = exact(second.p),
      up = cmp(to, from) >= 0,
      its = up ? ink.up : ink.down,
      mid = (a[0] + b[0]) / 2,
      k = up ? 1 : -1;
    c.fillStyle = thin(its, 0.09);
    c.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    stroke(mid, a[1], mid, b[1], thin(its, 0.9));
    stroke(mid - 4, b[1] + 5 * k, mid, b[1], thin(its, 0.9));
    stroke(mid + 4, b[1] + 5 * k, mid, b[1], thin(its, 0.9));
    const y = Math.max(16, Math.min(s.bottom - 12, b[1] - 16 * k)),
      n = Math.abs(places(first.t, second.t));
    flag(
      `${share(from, to)}   ${words(Math.abs(second.p - first.p))}   ${n} candles   ${span(second.t - first.t || lasts(iv))}`,
      mid,
      y,
      its,
    );
  },
});
