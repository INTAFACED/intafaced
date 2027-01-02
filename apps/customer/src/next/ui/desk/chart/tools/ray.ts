import { beyond, fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

export const ray = tool({
  shape: 'ray',
  name: 'Ray',
  spots: 2,
  icon: 'M4 18 21 7M4 18h.01M12 13h.01',
  group: 'Lines',
  lined: true,
  alerts: true,
  body: (px, py, [a, b], near) => fromLine(px, py, a as P, b as P, true) < near,
  draw: (w, _, [a, b], s) => {
    const end = beyond(a as P, b as P, s);
    w.stroke(a![0], a![1], end[0], end[1]);
  },
});
