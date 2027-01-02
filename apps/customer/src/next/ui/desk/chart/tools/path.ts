import { fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

/** Through as many points as somebody sets. It ends where the last one is pressed again. */
export const path = tool({
  shape: 'path',
  name: 'Path',
  spots: 2,
  more: true,
  icon: 'M3 18 9 8l5 7 7-10M16.500 5H21v4.500',
  group: 'Lines',
  of: 'line',
  lined: true,
  body: (px, py, c, near) => c.some((b, i) => i > 0 && fromLine(px, py, c[i - 1] as P, b) < near),
  draw: (w, _, c) => {
    w.path(c);
    const [a, b] = c.slice(-2) as [P, P],
      way = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 4) return;
    for (const turn of [0.45, -0.45]) w.stroke(b[0] - 10 * Math.cos(way + turn), b[1] - 10 * Math.sin(way + turn), b[0], b[1], w.color, []);
  },
});
