import { thin } from '../../look/chart.ts';
import { fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

/** The third spot says how far above or below the line its parallel runs. */
const apart = (c: readonly P[]): number => {
  const [a, b, d] = c as [P, P, P];
  const k = b[0] === a[0] ? 0 : (d[0] - a[0]) / (b[0] - a[0]);
  return d[1] - (a[1] + (b[1] - a[1]) * k);
};
export const channel = tool({
  shape: 'channel',
  name: 'Channel',
  spots: 3,
  icon: 'M3 14 17 4M7 20 21 10',
  group: 'Lines',
  lined: true,
  alerts: true,
  body: (px, py, c, near) => {
    const [a, b] = c as [P, P],
      off = c.length > 2 ? apart(c) : 0;
    return fromLine(px, py, a, b) < near || fromLine(px, py, [a[0], a[1] + off], [b[0], b[1] + off]) < near;
  },
  draw: ({ c, color, stroke }, _, at) => {
    const [a, b] = at as [P, P];
    if (at.length > 2) {
      const off = apart(at);
      c.fillStyle = thin(color, 0.06);
      c.beginPath();
      c.moveTo(a[0], a[1]);
      c.lineTo(b[0], b[1]);
      c.lineTo(b[0], b[1] + off);
      c.lineTo(a[0], a[1] + off);
      c.fill();
      stroke(a[0], a[1] + off, b[0], b[1] + off);
      stroke(a[0], a[1] + off / 2, b[0], b[1] + off / 2, thin(color, 0.5), [4, 4]);
    }
    stroke(a[0], a[1], b[0], b[1]);
  },
});
