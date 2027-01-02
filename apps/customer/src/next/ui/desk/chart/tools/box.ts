import { thin } from '../../look/chart.ts';
import { inside, type P } from './geometry.ts';
import { tool } from './tool.ts';

export const box = tool({
  shape: 'box',
  name: 'Box',
  spots: 2,
  icon: 'M4 6h16v12H4z',
  group: 'Areas',
  lined: true,
  // By its edge. What stands in it can still be pulled.
  body: (px, py, c, near) => {
    const [a, b] = c as [P, P];
    return (
      Math.min(Math.abs(px - a[0]), Math.abs(px - b[0]), Math.abs(py - a[1]), Math.abs(py - b[1])) < near && inside(px, py, a, b, near)
    );
  },
  draw: ({ c, color, dashes }, _, at) => {
    const [a, b] = at as [P, P];
    c.fillStyle = thin(color, 0.07);
    c.strokeStyle = thin(color, 0.8);
    c.beginPath();
    c.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    c.fill();
    c.setLineDash(dashes as number[]);
    c.stroke();
    c.setLineDash([]);
  },
});
