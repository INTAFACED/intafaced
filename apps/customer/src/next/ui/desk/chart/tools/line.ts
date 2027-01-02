import { fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

export const line = tool({
  shape: 'line',
  name: 'Trend line',
  short: 'Line',
  spots: 2,
  icon: 'M5 19 19 5M3 21l2-2M21 3l-2 2',
  group: 'Lines',
  key: 'T',
  lined: true,
  alerts: true,
  body: (px, py, [a, b], near) => fromLine(px, py, a as P, b as P) < near,
  draw: (w, _, [a, b]) => w.stroke(a![0], a![1], b![0], b![1]),
});
