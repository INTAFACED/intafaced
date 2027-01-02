import { thin } from '../../look/chart.ts';
import { within, type P } from './geometry.ts';
import { span } from './say.ts';
import { tool } from './tool.ts';

export const dates = tool({
  shape: 'dates',
  name: 'Date range',
  spots: 2,
  icon: 'M3 4v16M21 4v16M7 12h10M14.500 9l3 3-3 3',
  group: 'Measure',
  desk: true,
  of: 'measure',
  timed: true,
  body: (px, py, c, near) => {
    const [a, b] = c as [P, P];
    return (
      (within(py, a[1], b[1], near) && Math.min(Math.abs(px - a[0]), Math.abs(px - b[0])) < near) ||
      (within(px, a[0], b[0], near) && Math.abs(py - (a[1] + b[1]) / 2) < near)
    );
  },
  draw: ({ c, color, stroke, flag, places }, d, at, s) => {
    const [a, b] = at as [P, P],
      [first, second] = [d.at[0]!, d.at[1]!],
      [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])],
      mid = (y0 + y1) / 2,
      k = b[0] >= a[0] ? 1 : -1;
    c.fillStyle = thin(color, 0.06);
    c.fillRect(Math.min(a[0], b[0]), y0, Math.abs(b[0] - a[0]), y1 - y0);
    stroke(a[0], y0, a[0], y1);
    stroke(b[0], y0, b[0], y1);
    stroke(a[0], mid, b[0], mid, color, []);
    stroke(b[0] - 5 * k, mid - 4, b[0], mid, color, []);
    stroke(b[0] - 5 * k, mid + 4, b[0], mid, color, []);
    flag(
      `${Math.abs(places(first.t, second.t))} candles   ${span(second.t - first.t)}`,
      (a[0] + b[0]) / 2,
      Math.max(16, Math.min(s.bottom - 12, y1 + 16)),
      color,
    );
  },
});
