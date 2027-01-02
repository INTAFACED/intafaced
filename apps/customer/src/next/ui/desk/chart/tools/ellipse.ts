import { thin } from '../../look/chart.ts';
import type { P } from './geometry.ts';
import { tool } from './tool.ts';

/** Its middle, and how far it goes sideways and up. */
const round = ([a, b]: readonly P[]): readonly [x: number, y: number, wide: number, high: number] => {
  const [[x0, y0], [x1, y1]] = [a as P, b as P];
  return [(x0 + x1) / 2, (y0 + y1) / 2, Math.max(1, Math.abs(x1 - x0) / 2), Math.max(1, Math.abs(y1 - y0) / 2)];
};
export const ellipse = tool({
  shape: 'ellipse',
  name: 'Ellipse',
  spots: 2,
  icon: 'M21 12a9 6 0 1 1-18 0 9 6 0 1 1 18 0',
  group: 'Areas',
  of: 'box',
  lined: true,
  // By its edge, as a box is. What stands in it can still be pulled.
  body: (px, py, c, near) => {
    const [x, y, wide, high] = round(c),
      far = Math.hypot((px - x) / wide, (py - y) / high);
    // How far it is along the way to the middle.
    return far > 0 && Math.abs(1 - 1 / far) * Math.hypot(px - x, py - y) < near;
  },
  draw: ({ c, color, dashes }, _, at) => {
    const [x, y, wide, high] = round(at);
    c.fillStyle = thin(color, 0.07);
    c.strokeStyle = thin(color, 0.8);
    c.beginPath();
    c.ellipse(x, y, wide, high, 0, 0, 2 * Math.PI);
    c.fill();
    c.setLineDash(dashes as number[]);
    c.stroke();
    c.setLineDash([]);
  },
});
