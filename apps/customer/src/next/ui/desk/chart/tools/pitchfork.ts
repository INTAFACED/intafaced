import { thin } from '../../look/chart.ts';
import { beyond, fromLine, type P } from './geometry.ts';
import { tool } from './tool.ts';

/** Its three lines, each from where it begins: out of the handle through the middle of the two others, and from each of those beside it. */
function prongs([a, b, e]: readonly [P, P, P]): readonly (readonly [P, P])[] {
  const [dx, dy] = [(b[0] + e[0]) / 2 - a[0], (b[1] + e[1]) / 2 - a[1]];
  return [a, b, e].map((from) => [from, [from[0] + dx, from[1] + dy]] as const);
}
export const pitchfork = tool({
  shape: 'pitchfork',
  name: 'Pitchfork',
  spots: 3,
  icon: 'M3 12h18M8 6h13M8 18h13M8 6v12',
  group: 'Lines',
  of: 'line',
  lined: true,
  body: (px, py, c, near) => {
    const [a, b, e] = c as [P, P, P | undefined];
    if (!e) return fromLine(px, py, a, b) < near;
    return fromLine(px, py, b, e) < near || prongs([a, b, e]).some(([from, to]) => fromLine(px, py, from, to, true) < near);
  },
  draw: ({ c, color, stroke }, _, at, s) => {
    const [a, b, e] = at as [P, P, P | undefined];
    if (!e) return stroke(a[0], a[1], b[0], b[1]);
    const [middle, one, other] = prongs([a, b, e]).map(([from, to]) => [from, beyond(from, to, s)] as const) as [
      readonly [P, P],
      readonly [P, P],
      readonly [P, P],
    ];
    c.fillStyle = thin(color, 0.05);
    c.beginPath();
    c.moveTo(...one[0]);
    c.lineTo(...one[1]);
    c.lineTo(...other[1]);
    c.lineTo(...other[0]);
    c.fill();
    stroke(b[0], b[1], e[0], e[1], thin(color, 0.5), [3, 4]);
    for (const [from, to] of [middle, one, other]) stroke(from[0], from[1], to[0], to[1]);
  },
});
