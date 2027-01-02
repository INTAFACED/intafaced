import { fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

const HEAD = 11;
export const arrow = tool({
  shape: 'arrow',
  name: 'Arrow',
  spots: 2,
  icon: 'M5 19 19 5M10 5h9v9',
  group: 'Lines',
  of: 'line',
  lined: true,
  body: (px, py, [a, b], near) => fromLine(px, py, a as P, b as P) < near,
  draw: (w, _, at) => {
    const [a, b] = at as [P, P],
      way = Math.atan2(b[1] - a[1], b[0] - a[0]),
      side = (turn: number): P => [b[0] - HEAD * Math.cos(way + turn), b[1] - HEAD * Math.sin(way + turn)];
    w.stroke(a[0], a[1], b[0], b[1]);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 4) return;
    for (const [x, y] of [side(0.45), side(-0.45)]) w.stroke(x, y, b[0], b[1], w.color, []);
  },
});
