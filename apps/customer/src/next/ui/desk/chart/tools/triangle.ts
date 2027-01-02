import { thin } from '../../look/chart.ts';
import { fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

export const triangle = tool({
  shape: 'triangle',
  name: 'Triangle',
  spots: 3,
  icon: 'M4 19 11 4l9 13z',
  group: 'Areas',
  of: 'line',
  lined: true,
  body: (px, py, c, near) => c.some((a, i) => fromLine(px, py, a, c[(i + 1) % c.length] as P) < near),
  draw: ({ c, color, path }, _, at) => {
    const [a, b, e] = at as [P, P, P | undefined];
    if (!e) return path([a, b]);
    c.fillStyle = thin(color, 0.07);
    c.beginPath();
    c.moveTo(...a);
    c.lineTo(...b);
    c.lineTo(...e);
    c.fill();
    path([a, b, e, a]);
  },
});
