import type { Spot } from '../drawings.ts';
import { HOUR, tool } from './tool.ts';

const placed = (a: Spot): readonly Spot[] => [a, { t: a.t + HOUR, p: a.p }];
export const hray = tool({
  shape: 'hray',
  name: 'Horizontal ray',
  short: 'H. ray',
  spots: 1,
  icon: 'M5 12h17M3 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  group: 'Lines',
  key: 'J',
  of: 'ray',
  lined: true,
  worded: true,
  alerts: true,
  placed,
  // One press made it, and only that one is an end. What stands behind it is for an older app.
  points: (d, s) => d.at.slice(0, 1).map((a) => [s.x(a.t), s.y(a.p)]),
  body: (px, py, [a], near) => Math.abs(py - a![1]) < near && px > a![0] - near,
  // Its one end is where it begins. The rest of it goes along.
  moves: (d, grip, _, to, snap) => (grip === 'body' ? undefined : { ...d, at: placed({ t: to.t, p: snap(to.p) }) }),
  draw: (w, d, [a], s) => {
    const y = Math.round(a![1]) + 0.5,
      at = w.words(d.at[0]!.p),
      text = d.words ? `${d.words}  ${at}` : at;
    if (a![0] > s.right) return;
    w.stroke(a![0], y, s.right, y);
    w.tell(text, s.right - 8 - w.width(text), y - 8);
  },
});
