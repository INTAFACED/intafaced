/** What somebody counts in the swings of a market: each turn is pressed once and carries its name. */
import { thin } from '../../look/chart.ts';
import { fromLine, type P } from './geometry.ts';
import { type Pen, type Tool, tool } from './tool.ts';

/** The names stand outside: over a high, under a low. */
function named({ path, say, color }: Pen, c: readonly P[], names: readonly string[]): void {
  path(c);
  c.forEach(([x, y], i) => {
    const beside = c[i - 1] ?? c[i + 1];
    if (names[i] && beside) say(names[i], x, y + (y <= beside[1] ? -13 : 13), color, 'center', 560);
  });
}
const swings = (px: number, py: number, c: readonly P[], near: number): boolean =>
  c.some((b, i) => i > 0 && fromLine(px, py, c[i - 1] as P, b) < near);

const count = <const S extends string>(shape: S, name: string, short: string, names: readonly string[], icon: string): Tool<S> =>
  tool({
    shape,
    name,
    short,
    spots: names.length,
    icon,
    group: 'Patterns',
    of: 'line',
    lined: true,
    body: swings,
    draw: (w, _, c) => named(w, c, names),
  });
export const impulse = count('impulse', 'Elliott impulse', 'Impulse', ['', '1', '2', '3', '4', '5'], 'M3 20 7 13l3 3 5-9 2 4 4-8');
export const correction = count('correction', 'Elliott correction', 'ABC', ['', 'A', 'B', 'C'], 'M3 4l6 11 5-6 6 11');

/** Which turns are held against each other: how far the second leg goes back over the first. */
const LEGS: readonly (readonly [from: number, over: number, to: number])[] = [
  [0, 1, 2],
  [1, 2, 3],
  [2, 3, 4],
  [0, 1, 4],
];
export const xabcd = tool({
  shape: 'xabcd',
  name: 'XABCD pattern',
  short: 'XABCD',
  spots: 5,
  icon: 'M3 19 8 5l4 8 4-6 5 12M3 19l9-6 9 6',
  group: 'Patterns',
  of: 'line',
  lined: true,
  body: swings,
  draw: (w, d, c) => {
    const { c: paper, color, stroke, tell, width } = w;
    paper.fillStyle = thin(color, 0.06);
    for (const [a, b, e] of [c.slice(0, 3), c.slice(2, 5)])
      if (a && b && e) {
        paper.beginPath();
        paper.moveTo(...a);
        paper.lineTo(...b);
        paper.lineTo(...e);
        paper.fill();
      }
    for (const [from, over, to] of LEGS) {
      const [a, b] = [c[from], c[to]],
        [x, y, z] = [d.at[from], d.at[over], d.at[to]];
      if (!a || !b || !x || !y || !z) continue;
      stroke(a[0], a[1], b[0], b[1], thin(color, 0.45), [3, 4]);
      if (x.p === y.p) continue;
      const text = Math.abs((z.p - y.p) / (x.p - y.p)).toFixed(3);
      tell(text, (a[0] + b[0] - width(text)) / 2, (a[1] + b[1]) / 2);
    }
    named(w, c, ['X', 'A', 'B', 'C', 'D']);
  },
});
