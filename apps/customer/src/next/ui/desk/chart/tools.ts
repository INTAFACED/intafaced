/**
 * The tools that came after the first eleven: what each one looks like, how it is grabbed, how it moves. They are kept as one of the eleven, with their own
 * name beside it (`as` in `drawings.ts`), so an app from before still opens what was drawn with them.
 */
import { cmp, div, sub } from '../../../base/dec.ts';
import { percent } from '../../../base/format.ts';
import type { Dec } from '../../../plug.ts';
import { plotInk as ink, thin } from '../look/chart.ts';
import { type Drawing, type Grip, type P, type Paper, type Shape, type Spot, beyond, fromLine } from './drawings.ts';
import { fullTime } from './scale.ts';
import { DAY, type Interval, lasts } from './steps.ts';

export type Added = 'extended' | 'hray' | 'vertical' | 'extension' | 'prices' | 'dates' | 'vwap' | 'pitchfork' | 'brush';

const HOUR = 3_600_000;
/** All the spots that are kept of it. One that is set with one press gets a second, or an older app would have half a line. */
export function placed(kind: Shape, at: readonly Spot[]): readonly Spot[] {
  const a = at[0];
  if (!a) return at;
  return kind === 'hray' || kind === 'vwap' ? [a, { t: a.t + HOUR, p: a.p }] : kind === 'vertical' ? [a, { t: a.t, p: a.p * 1.01 }] : at;
}

/** Where the move from the second to the third spot would end if it went as far as the first one did. */
export const EXTENDS: readonly number[] = [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618];
export const extended = ([a, b, c]: readonly Spot[], share: number): number => (c?.p ?? 0) + ((b?.p ?? 0) - (a?.p ?? 0)) * share;
/** From where to where its levels run. */
const reach = (c: readonly P[]): readonly [number, number] => {
  const from = Math.min((c[1] as P)[0], (c[2] as P)[0]);
  return [from, Math.max(...c.map(([x]) => x), from + 90)];
};

/** The three lines of a pitchfork, each from where it begins: out of the handle through the middle of the two others, and from each of those beside it. */
function prongs([a, b, e]: readonly [P, P, P]): readonly (readonly [P, P])[] {
  const [dx, dy] = [(b[0] + e[0]) / 2 - a[0], (b[1] + e[1]) / 2 - a[1]];
  return [a, b, e].map((from) => [from, [from[0] + dx, from[1] + dy]] as const);
}

/** Undefined: it is none of these. */
export function gripsTool(
  d: Drawing,
  kind: Shape,
  px: number,
  py: number,
  c: readonly P[],
  s: Paper,
  near: number,
): Grip | null | undefined {
  const [a, b] = c as [P, P],
    within = (v: number, one: number, two: number): boolean => v >= Math.min(one, two) - near && v <= Math.max(one, two) + near,
    on = (yes: boolean): Grip | null => (yes ? 'body' : null);
  switch (kind) {
    case 'extended':
      return on(fromLine(px, py, a, b, true) < near || fromLine(px, py, b, a, true) < near);
    case 'hray':
      return on(Math.abs(py - a[1]) < near && px > a[0] - near);
    case 'vertical':
      return on(Math.abs(px - a[0]) < near);
    case 'prices':
      return on(
        (within(px, a[0], b[0]) && Math.min(Math.abs(py - a[1]), Math.abs(py - b[1])) < near) ||
          (within(py, a[1], b[1]) && Math.abs(px - (a[0] + b[0]) / 2) < near),
      );
    case 'dates':
      return on(
        (within(py, a[1], b[1]) && Math.min(Math.abs(px - a[0]), Math.abs(px - b[0])) < near) ||
          (within(px, a[0], b[0]) && Math.abs(py - (a[1] + b[1]) / 2) < near),
      );
    case 'pitchfork': {
      const e = c[2];
      if (!e) return on(fromLine(px, py, a, b) < near);
      return on(fromLine(px, py, b, e) < near || prongs([a, b, e]).some(([from, to]) => fromLine(px, py, from, to, true) < near));
    }
    case 'extension': {
      const e = c[2];
      if (!e) return on(fromLine(px, py, a, b) < near);
      const [x0, x1] = reach(c);
      return on(
        fromLine(px, py, a, b) < near ||
          fromLine(px, py, b, e) < near ||
          (within(px, x0, x1) && EXTENDS.some((l) => Math.abs(py - s.y(extended(d.at, l))) < near)),
      );
    }
    default:
      return undefined;
  }
}
/** Undefined: it moves as the first ones do. */
export function movedTool(d: Drawing, kind: Shape, grip: Grip, from: Spot, to: Spot, snap: (p: number) => number): Drawing | undefined {
  const a = d.at[0],
    dt = to.t - from.t;
  if (!a) return undefined;
  if (kind === 'vertical') return { ...d, at: placed(kind, [{ t: grip === 'body' ? a.t + dt : to.t, p: a.p }]) };
  if (kind === 'vwap') return { ...d, at: placed(kind, [grip === 'body' ? { t: a.t + dt, p: a.p } : to]) };
  // All of it by the same step, or the whole prices at its two corners would bend it.
  if (kind === 'brush') {
    const by = snap(a.p + to.p - from.p) - a.p;
    return { ...d, at: d.at.map(({ t, p }) => ({ t: t + dt, p: Number((p + by).toPrecision(12)) })) };
  }
  // Its one end is where it begins. The rest of it goes along.
  if (kind === 'hray' && grip !== 'body') return { ...d, at: placed(kind, [{ t: to.t, p: snap(to.p) }]) };
  return undefined;
}
/** With Shift held a line stands level, upright, or halfway between. */
export function evened(dx: number, dy: number): readonly [dx: number, dy: number] {
  const eighth = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)),
    far = Math.max(Math.abs(dx), Math.abs(dy));
  if (eighth % 4 === 0) return [dx, 0];
  if (eighth % 2 === 0) return [0, dy];
  return [Math.sign(dx) * far, Math.sign(dy) * far];
}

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
