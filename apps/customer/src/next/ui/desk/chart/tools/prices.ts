import { cmp } from '../../../../base/dec.ts';
import { plotInk as ink, thin } from '../../look/chart.ts';
import { within, type P } from './geometry.ts';
import { share } from './say.ts';
import { tool } from './tool.ts';

export const prices = tool({
  shape: 'prices',
  name: 'Price range',
  spots: 2,
  icon: 'M4 3h16M4 21h16M12 7v10M9 9.500l3-3 3 3',
  group: 'Measure',
  desk: true,
  of: 'measure',
  body: (px, py, c, near) => {
    const [a, b] = c as [P, P];
    return (
      (within(px, a[0], b[0], near) && Math.min(Math.abs(py - a[1]), Math.abs(py - b[1])) < near) ||
      (within(py, a[1], b[1], near) && Math.abs(px - (a[0] + b[0]) / 2) < near)
    );
  },
  draw: ({ c, stroke, flag, exact, words }, d, at, s) => {
    const [a, b] = at as [P, P],
      [first, second] = [d.at[0]!, d.at[1]!],
      from = exact(first.p),
      to = exact(second.p),
      up = cmp(to, from) >= 0,
      its = up ? ink.up : ink.down,
      [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])],
      mid = (x0 + x1) / 2,
      k = up ? 1 : -1;
    c.fillStyle = thin(its, 0.07);
    c.fillRect(x0, Math.min(a[1], b[1]), x1 - x0, Math.abs(b[1] - a[1]));
    stroke(x0, a[1], x1, a[1], its);
    stroke(x0, b[1], x1, b[1], its);
    stroke(mid, a[1], mid, b[1], its, []);
    stroke(mid - 4, b[1] + 5 * k, mid, b[1], its, []);
    stroke(mid + 4, b[1] + 5 * k, mid, b[1], its, []);
    flag(`${share(from, to)}   ${words(Math.abs(second.p - first.p))}`, mid, Math.max(16, Math.min(s.bottom - 12, b[1] - 16 * k)), its);
  },
});
