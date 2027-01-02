/** A trade that isn't made yet: its entry, its stop and its target. */
import { cmp, div, sub } from '../../../../base/dec.ts';
import { plotInk as ink, thin } from '../../look/chart.ts';
import type { Spot } from '../drawings.ts';
import { inside, within, type P } from './geometry.ts';
import { share } from './say.ts';
import { type Tool, tool } from './tool.ts';

/** As it first stands: a stop one part away, a target two parts, `reach` wide. */
export function planned(way: 1 | -1, at: Spot, part: number, reach: number, snap: (p: number) => number): Spot[] {
  return [at, { t: at.t + reach, p: snap(at.p - way * part) }, { t: at.t + reach, p: snap(at.p + 2 * way * part) }];
}
const plan = <const S extends 'long' | 'short'>(shape: S, way: 1 | -1, word: string, icon: string): Tool<S> =>
  tool({
    shape,
    name: `${word} position`,
    short: word,
    spots: 1,
    icon,
    group: 'Plan a trade',
    plan: way,
    end: (i, px, py, c, near) => i > 0 && Math.abs(py - c[i]![1]) < near && within(px, c[0]![0], c[1]![0], 0),
    body: (px, py, c, near) => {
      const ys = c.map((q) => q[1]);
      return inside(px, py, [c[0]![0], Math.min(...ys)], [c[1]![0], Math.max(...ys)], near);
    },
    // Stop and target move up and down only, each on its own side of the entry.
    moves: (d, grip, _, to, snap) => {
      if (grip === 'body' || !grip) return undefined;
      const entry = d.at[0]!.p,
        above = way > 0 === (grip === 2),
        p = snap(above ? Math.max(entry, to.p) : Math.min(entry, to.p));
      return { ...d, at: d.at.map((a, i) => (i === grip ? { t: i === 1 ? to.t : a.t, p } : a)) };
    },
    draw: ({ c, picked, stroke, flag, exact, words }, d, at) => {
      const [a, b, e] = at as [P, P | undefined, P | undefined];
      if (!b || !e) return;
      const x0 = Math.min(a[0], b[0]),
        w = Math.abs(b[0] - a[0]),
        [entry, stop, target] = [exact(d.at[0]!.p), exact(d.at[1]!.p), exact(d.at[2]!.p)],
        risk = sub(entry, stop),
        r = cmp(risk, '0') === 0 ? null : div(sub(target, entry), risk, 'half-up');
      c.fillStyle = thin(ink.rise, picked ? 0.13 : 0.09);
      c.fillRect(x0, Math.min(a[1], e[1]), w, Math.abs(e[1] - a[1]));
      c.fillStyle = thin(ink.fall, picked ? 0.17 : 0.12);
      c.fillRect(x0, Math.min(a[1], b[1]), w, Math.abs(b[1] - a[1]));
      stroke(x0, a[1], x0 + w, a[1], thin(ink.last, 0.8));
      stroke(x0, e[1], x0 + w, e[1], thin(ink.up, 0.7));
      stroke(x0, b[1], x0 + w, b[1], thin(ink.down, 0.7));
      const up = e[1] < a[1] ? -1 : 1,
        mid = x0 + w / 2;
      flag(`Take profit ${words(Number(target))}  ${share(entry, target)}`, mid, e[1] + 12 * up, ink.up);
      flag(`Stop ${words(Number(stop))}  ${share(entry, stop)}`, mid, b[1] - 12 * up, ink.down);
      if (r) flag(`${word} ${words(Number(entry))}   ${Number(r).toFixed(2)}R`, mid, a[1], ink.last);
    },
    knobs: ([a, b, e]) => [a!, ...(b ? [b] : []), ...(e ? [[(a![0] + e[0]) / 2, e[1]] as P] : [])],
  });
export const long = plan('long', 1, 'Long', 'M4 4h16v10H4zM4 14h16v5H4zM12 11V7m-2 2 2-2 2 2');
export const short = plan('short', -1, 'Short', 'M4 5h16v5H4zM4 10h16v10H4zM12 13v4m-2-2 2 2 2-2');
