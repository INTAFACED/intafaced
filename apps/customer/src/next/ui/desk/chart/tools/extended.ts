import { beyond, fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

export const extended = tool({
  shape: 'extended',
  name: 'Extended line',
  short: 'Extended',
  spots: 2,
  icon: 'M2 20 22 4M8 15h.01M16 9h.01',
  group: 'Lines',
  of: 'line',
  lined: true,
  alerts: true,
  body: (px, py, c, near) => {
    const [a, b] = c as [P, P];
    return fromLine(px, py, a, b, true) < near || fromLine(px, py, b, a, true) < near;
  },
  draw: (w, _, c, s) => {
    const [a, b] = c as [P, P],
      from = beyond(b, a, s),
      to = beyond(a, b, s);
    w.stroke(from[0], from[1], to[0], to[1]);
  },
});
