/** How the tools that came after the first eleven (`tools.ts`) are drawn. It comes with `shapes.ts`, once a chart has something drawn on it. */
import { cmp, div, sub } from '../../../base/dec.ts';
import { percent } from '../../../base/format.ts';
import type { Dec } from '../../../plug.ts';
import { plotInk as ink, thin } from '../look/chart.ts';
import { type Drawing, type P, type Paper, type Shape, type Spot, beyond } from './drawings.ts';
import { fullTime } from './scale.ts';
import { DAY, type Interval, lasts } from './steps.ts';
import { EXTENDS, extended, prongs, reach } from './tools.ts';

/** What `drawShape` draws with. */
export interface Brush {
  c: CanvasRenderingContext2D;
  color: string;
  stroke(x1: number, y1: number, x2: number, y2: number, ink?: string, dash?: readonly number[]): void;
  /** One line through all of these. */
  path(through: readonly P[]): void;
  flag(text: string, x: number, y: number, color: string): void;
  /** Words that stand clear of everything that crosses them. `y` is their middle. */
  tell(text: string, x: number, y: number, ink?: string): void;
  width(text: string): number;
  /** Lines at these shares, each with its price, the most important ones first where there is room for few. */
  rungs(shares: readonly number[], first: readonly number[], price: (share: number) => number, x0: number, x1: number): void;
  words(p: number): string;
  exact(p: number): Dec;
  iv: Interval;
  places(a: number, b: number): number;
  span(ms: number): string;
}
/** False: it is none of these. */
export function drawTool(d: Drawing, kind: Shape, p: readonly P[], s: Paper, w: Brush): boolean {
  const [a, b, e] = p as [P, P, P | undefined],
    [first, second] = d.at as [Spot, Spot],
    { c, color, stroke } = w;
  switch (kind) {
    case 'extended': {
      const from = beyond(b, a, s),
        to = beyond(a, b, s);
      stroke(from[0], from[1], to[0], to[1]);
      return true;
    }
    case 'hray': {
      const y = Math.round(a[1]) + 0.5,
        text = d.words ? `${d.words}  ${w.words(first.p)}` : w.words(first.p);
      if (a[0] > s.right) return true;
      stroke(a[0], y, s.right, y);
      w.tell(text, s.right - 8 - w.width(text), y - 8);
      return true;
    }
    case 'vertical': {
      const x = Math.round(a[0]) + 0.5,
        when = fullTime(first.t, lasts(w.iv) >= DAY, Date.now()),
        text = d.words ? `${d.words}  ${when}` : when,
        wide = w.width(text);
      stroke(x, s.top, x, s.bottom);
      if (x > s.left && x < s.right) w.tell(text, x + 6 + wide > s.right ? x - 6 - wide : x + 6, s.bottom - 12);
      return true;
    }
    case 'prices': {
      const from = w.exact(first.p),
        to = w.exact(second.p),
        up = cmp(to, from) >= 0,
        its = up ? ink.up : ink.down,
        [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])],
        mid = (x0 + x1) / 2,
        k = up ? 1 : -1;
      c.fillStyle = thin(its, 0.07);
      c.fillRect(x0, Math.min(a[1], b[1]), x1 - x0, Math.abs(b[1] - a[1]));
      stroke(x0, a[1], x1, a[1], its);
      stroke(x0, b[1], x1, b[1], its);
      stroke(mid, a[1], mid, b[1], its, []);
      stroke(mid - 4, b[1] + 5 * k, mid, b[1], its, []);
      stroke(mid + 4, b[1] + 5 * k, mid, b[1], its, []);
      w.flag(
        `${percent(div(sub(to, from), from, 'half-up'))}   ${w.words(Math.abs(second.p - first.p))}`,
        mid,
        Math.max(16, Math.min(s.bottom - 12, b[1] - 16 * k)),
        its,
      );
      return true;
    }
    case 'dates': {
      const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])],
        mid = (y0 + y1) / 2,
        k = b[0] >= a[0] ? 1 : -1;
      c.fillStyle = thin(color, 0.06);
      c.fillRect(Math.min(a[0], b[0]), y0, Math.abs(b[0] - a[0]), y1 - y0);
      stroke(a[0], y0, a[0], y1);
      stroke(b[0], y0, b[0], y1);
      stroke(a[0], mid, b[0], mid, color, []);
      stroke(b[0] - 5 * k, mid - 4, b[0], mid, color, []);
      stroke(b[0] - 5 * k, mid + 4, b[0], mid, color, []);
      w.flag(
        `${Math.abs(w.places(first.t, second.t))} candles   ${w.span(second.t - first.t)}`,
        (a[0] + b[0]) / 2,
        Math.max(16, Math.min(s.bottom - 12, y1 + 16)),
        color,
      );
      return true;
    }
    case 'pitchfork': {
      if (!e) {
        stroke(a[0], a[1], b[0], b[1]);
        return true;
      }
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
      return true;
    }
    case 'brush':
      w.path(p);
      return true;
    case 'extension': {
      stroke(a[0], a[1], b[0], b[1], thin(color, 0.5), [3, 4]);
      if (!e) return true;
      stroke(b[0], b[1], e[0], e[1], thin(color, 0.5), [3, 4]);
      const [x0, x1] = reach(p);
      w.rungs(EXTENDS, [0, 1, 1.618, 0.618, 1.272, 2, 2.618, 0.382], (l) => extended(d.at, l), x0, x1);
      return true;
    }
    default:
      return false;
  }
}
