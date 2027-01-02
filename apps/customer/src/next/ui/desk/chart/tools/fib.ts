import { thin } from '../../look/chart.ts';
import { within, type P } from './geometry.ts';
import { tool } from './tool.ts';

const LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
export const fib = tool({
  shape: 'fib',
  name: 'Fibonacci',
  short: 'Fib',
  spots: 2,
  icon: 'M3 4h18M3 10h18M3 14h18M3 20h18',
  group: 'Areas',
  key: 'F',
  lined: true,
  body: (px, py, c, near) => {
    const [a, b] = c as [P, P];
    return within(px, a[0], b[0], near) && LEVELS.some((l) => Math.abs(py - (b[1] + (a[1] - b[1]) * l)) < near);
  },
  draw: (w, d, c) => {
    const [a, b] = c as [P, P],
      [first, second] = d.at,
      x0 = Math.min(a[0], b[0]);
    w.stroke(a[0], a[1], b[0], b[1], thin(w.color, 0.35), [3, 4]);
    w.rungs(
      LEVELS,
      [0, 1, 0.5, 0.618, 0.382, 0.236, 0.786, 1.618],
      (l) => second!.p + (first!.p - second!.p) * l,
      x0,
      Math.max(a[0], b[0], x0 + 60),
    );
  },
});
