/** Drawings: where they stand (a time and a price, so they are the same on every interval), what they look like, how they are grabbed. */
import { sameValue } from '../../../base/known.ts';
import type { Time } from '../../../plug.ts';

export type Shape = 'line' | 'ray' | 'level' | 'channel' | 'box' | 'fib' | 'measure' | 'text' | 'long' | 'short';
export interface Spot {
  t: Time;
  p: number;
}
export interface Drawing {
  id: string;
  shape: Shape;
  at: readonly Spot[];
  ink?: string;
  words?: string;
  locked?: boolean;
}
export const SHAPES: readonly { shape: Shape; name: string; spots: number; icon: string }[] = [
  { shape: 'line', name: 'Line', spots: 2, icon: 'M5 19 19 5M3 21l2-2M21 3l-2 2' },
  { shape: 'ray', name: 'Ray', spots: 2, icon: 'M4 18 21 7M4 18h.01M12 13h.01' },
  { shape: 'level', name: 'Level', spots: 1, icon: 'M3 12h18M8 12h.01' },
  { shape: 'channel', name: 'Channel', spots: 3, icon: 'M3 14 17 4M7 20 21 10' },
  { shape: 'box', name: 'Box', spots: 2, icon: 'M4 6h16v12H4z' },
  { shape: 'fib', name: 'Fibonacci', spots: 2, icon: 'M3 4h18M3 10h18M3 14h18M3 20h18' },
  { shape: 'measure', name: 'Measure', spots: 2, icon: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4' },
  { shape: 'text', name: 'Text', spots: 1, icon: 'M5 6V4h14v2M12 4v16M9 20h6' },
  { shape: 'long', name: 'Long position', spots: 1, icon: 'M4 4h16v10H4zM4 14h16v5H4zM12 11V7m-2 2 2-2 2 2' },
  { shape: 'short', name: 'Short position', spots: 1, icon: 'M4 5h16v5H4zM4 10h16v10H4zM12 13v4m-2-2 2 2 2-2' },
];
export const spotsOf = (shape: Shape): number => SHAPES.find((s) => s.shape === shape)?.spots ?? 2;
export const LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];

/** Where a spot stands on the screen, and the frame it may fill. */
export interface Paper {
  x(t: Time): number;
  y(p: number): number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
type P = readonly [number, number];
export const onPaper = (d: Drawing, s: Paper): P[] => d.at.map((a) => [s.x(a.t), s.y(a.p)]);

/** How far a point is from a piece of a line; `on` goes past its second end. */
export function fromLine(px: number, py: number, a: P, b: P, on = false): number {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = dx * dx + dy * dy;
  let k = len ? ((px - a[0]) * dx + (py - a[1]) * dy) / len : 0;
  k = Math.max(0, on ? k : Math.min(1, k));
  return Math.hypot(px - a[0] - k * dx, py - a[1] - k * dy);
}
/** Where a ray leaves the paper. */
export function beyond(a: P, b: P, s: Paper): P {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  if (Math.abs(dx) < 1e-6) return [a[0], dy >= 0 ? s.bottom + 1e4 : s.top - 1e4];
  const x = dx > 0 ? Math.max(s.right, b[0]) : Math.min(s.left, b[0]);
  return [x, a[1] + (dy / dx) * (x - a[0])];
}
/** The parallel of a channel: the third spot says how far above or below the line it runs. */
export const apart = (c: readonly P[]): number => {
  const [a, b, d] = c as [P, P, P];
  const k = b[0] === a[0] ? 0 : (d[0] - a[0]) / (b[0] - a[0]);
  return d[1] - (a[1] + (b[1] - a[1]) * k);
};

export type Grip = number | 'body';
/** What of it lies under the pointer: one of its ends, or its body. Null: nothing. */
export function grips(d: Drawing, px: number, py: number, s: Paper, near = 6): Grip | null {
  const c = onPaper(d, s);
  for (let i = c.length - 1; i >= 0; i--) {
    const [x, y] = c[i] as P;
    if (
      d.shape === 'level' ||
      (d.shape === 'long' || d.shape === 'short'
        ? i > 0 &&
          Math.abs(py - y) < near &&
          px >= Math.min((c[0] as P)[0], (c[1] as P)[0]) &&
          px <= Math.max((c[0] as P)[0], (c[1] as P)[0])
        : Math.hypot(px - x, py - y) < near + 2)
    ) {
      if (d.shape === 'level') break;
      return i;
    }
  }
  const [a, b] = c as [P, P];
  const inside = (x0: number, y0: number, x1: number, y1: number) =>
    px >= Math.min(x0, x1) - near && px <= Math.max(x0, x1) + near && py >= Math.min(y0, y1) - near && py <= Math.max(y0, y1) + near;
  switch (d.shape) {
    case 'level':
      return Math.abs(py - a[1]) < near ? 'body' : null;
    case 'text':
      return inside(a[0], a[1] - 14, a[0] + 7 * (d.words?.length ?? 4), a[1] + 2) ? 'body' : null;
    case 'line':
      return fromLine(px, py, a, b) < near ? 'body' : null;
    case 'ray':
      return fromLine(px, py, a, b, true) < near ? 'body' : null;
    case 'channel': {
      const off = c.length > 2 ? apart(c) : 0;
      return fromLine(px, py, a, b) < near || fromLine(px, py, [a[0], a[1] + off], [b[0], b[1] + off]) < near ? 'body' : null;
    }
    case 'box': {
      const edge = Math.min(Math.abs(px - a[0]), Math.abs(px - b[0]), Math.abs(py - a[1]), Math.abs(py - b[1])) < near;
      return edge && inside(a[0], a[1], b[0], b[1]) ? 'body' : null;
    }
    case 'fib': {
      const x0 = Math.min(a[0], b[0]) - near,
        on = px >= x0 && px <= Math.max(a[0], b[0]) + near;
      return on && LEVELS.some((l) => Math.abs(py - (b[1] + (a[1] - b[1]) * l)) < near) ? 'body' : null;
    }
    case 'measure':
      return inside(a[0], a[1], b[0], b[1]) ? 'body' : null;
    default: {
      const ys = c.map((q) => q[1]);
      return inside(a[0], Math.min(...ys), b[0], Math.max(...ys)) ? 'body' : null;
    }
  }
}
/** The same drawing with one end, or all of it, somewhere else. */
export function moved(d: Drawing, grip: Grip, from: Spot, to: Spot, snap: (p: number) => number): Drawing {
  const dt = to.t - from.t,
    dp = to.p - from.p;
  const plan = d.shape === 'long' || d.shape === 'short';
  return {
    ...d,
    at: d.at.map((a, i) => {
      if (grip === 'body') return { t: a.t + dt, p: snap(a.p + dp) };
      if (i !== grip) return a;
      // Stop and target of a planned trade move up and down only, each on its own side of the entry.
      if (plan && i > 0) {
        const entry = (d.at[0] as Spot).p,
          above = (d.shape === 'long') === (i === 2);
        return { t: i === 1 ? to.t : a.t, p: snap(above ? Math.max(entry, to.p) : Math.min(entry, to.p)) };
      }
      return { t: to.t, p: snap(to.p) };
    }),
  };
}
/** A planned trade as it first stands: a stop one part away, a target two parts, `reach` wide. */
export function planned(shape: 'long' | 'short', at: Spot, part: number, reach: number, snap: (p: number) => number): Spot[] {
  const way = shape === 'long' ? 1 : -1;
  return [at, { t: at.t + reach, p: snap(at.p - way * part) }, { t: at.t + reach, p: snap(at.p + 2 * way * part) }];
}
/** A name no drawing of another chart or tab has. */
export const newId = (): string => `${Date.now().toString(36)}${Math.floor((performance.now() * 1000) % 46656).toString(36)}`;

export type Drawings = readonly Drawing[];
export const NONE: Drawings = [];
/** One drawing before and after a hand: without `was` it was drawn, without `is` it was removed. `n`: its place in the list. */
interface Change {
  n: number;
  was: Drawing | undefined;
  is: Drawing | undefined;
}
type Step = readonly Change[];
interface Steps {
  readonly back: Step[];
  ahead: Step[];
  /** What was done here in the last seconds: a save of another tab that hadn't heard of it doesn't take it away. */
  late: { step: Step; at: number; tries: number }[];
  /** The browser refused the last save, so what was done here stands on this page alone. */
  loose: boolean;
}
/** Usually a tab hears of the other in a few milliseconds. On a machine that is overloaded it took up to six seconds. */
const LATE = 8000;
const has = (all: Drawings, id: string): Drawing | undefined => all.find((d) => d.id === id);
const between = (a: Drawings, b: Drawings): Step => [
  ...a.flatMap((was, n) => (has(b, was.id) ? [] : [{ n, was, is: undefined }])),
  ...b.flatMap((is, n) => {
    const was = has(a, is.id);
    return sameValue(was, is) ? [] : [{ n, was, is }];
  }),
];
const turned = (step: Step): Step => step.map(({ n, was, is }) => ({ n, was: is, is: was }));
/** The step done to a list that may have changed since. What is gone from it stays gone, and of a drawing only what the step changed. `to`: nothing to do. */
function done(step: Step, to: Drawings): Drawings {
  const all = [...to];
  for (const { n, was, is } of step) {
    const i = all.findIndex((d) => d.id === (is ?? was)?.id),
      now = all[i];
    if (!is) {
      if (now) all.splice(i, 1);
    } else if (!was) {
      if (!now) all.splice(n, 0, is);
    } else if (now) {
      const next: Record<string, unknown> = { ...now };
      for (const k of ['at', 'ink', 'words', 'locked'] as const) if (!sameValue(was[k], is[k])) next[k] = is[k];
      all[i] = next as unknown as Drawing;
    }
  }
  return between(to, all).length ? all : to;
}
/**
 * Undo and redo for what is drawn. The steps belong to the list that stands now, which every chart of a market shares, and to no chart. So they go on
 * in whichever chart is pressed, and never reach another market or another person. A step is what one hand here changed, so what another tab drew stays.
 */
const stepsOf = new WeakMap<Drawings, Steps>();
function goesOn(steps: Steps, from: Drawings, to: Drawings, step?: Step): Drawings {
  const now = Date.now();
  if (!steps.loose) steps.late = steps.late.filter((one) => now - one.at < LATE);
  if (step) steps.late.push({ step, at: now, tries: 2 });
  stepsOf.delete(from);
  stepsOf.set(to, steps);
  return to;
}
/** `after` has to be a list of its own: an empty one that several markets start from would share their steps. */
export function did(before: Drawings, after: Drawings): void {
  const steps = stepsOf.get(before) ?? { back: [], ahead: [], late: [], loose: false },
    step = between(before, after);
  steps.back.push(step);
  if (steps.back.length > 100) steps.back.shift();
  steps.ahead = [];
  goesOn(steps, before, after, step);
}
/** The list one step back, or one ahead. Undefined: there is none. A step on what another tab removed since is passed over. */
export function stepFrom(now: Drawings, way: 'back' | 'ahead'): Drawings | undefined {
  const steps = stepsOf.get(now),
    back = way === 'back';
  if (!steps?.[way].length) return undefined;
  for (let step = steps[way].pop(); step; step = steps[way].pop()) {
    const next = done(back ? turned(step) : step, now);
    if (next === now) continue;
    const made = between(now, next);
    steps[back ? 'ahead' : 'back'].push(back ? turned(made) : made);
    return goesOn(steps, now, next, made);
  }
  return now;
}
/** Another tab saved `after` where `before` stood. Gives what stands from now on: that, and what was done here a moment ago and is missing in it. */
export function heard(before: Drawings, after: Drawings): Drawings {
  const steps = stepsOf.get(before);
  if (!steps || after === NONE) return after;
  const now = Date.now(),
    mine = steps.late.filter((one) => steps.loose || (one.tries > 0 && now - one.at < LATE)),
    next = mine.reduce((all, one) => done(one.step, all), after),
    to = between(after, next).length ? next : after;
  // Two hands on one drawing: each puts its own back twice at most, so the last one has it and the tabs come to rest.
  if (to !== after) for (const one of mine) one.tries--;
  return goesOn(steps, before, to);
}
export function saved(now: Drawings, ok: boolean): void {
  const steps = stepsOf.get(now);
  if (steps) steps.loose = !ok;
}
