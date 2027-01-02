/** Drawings: where they stand (a time and a price, so they are the same on every interval), what they look like, how they are grabbed. */
import { sameValue } from '../../../base/known.ts';
import { nth } from '../doing.ts';
import type { Known, Time } from '../../../plug.ts';
import type { Run } from './anchors.ts';
import { counts } from './counted.ts';
import type { Profile } from './profile.ts';
import { strokeIn, strokeOn } from './stroke.ts';
import { type Added, gripsTool, movedTool, placed } from './tools.ts';

/** What every version of the app can draw. */
type First = 'line' | 'ray' | 'level' | 'channel' | 'box' | 'fib' | 'measure' | 'text' | 'long' | 'short' | 'profile';
export type Shape = First | Added;
export interface Spot {
  t: Time;
  p: number;
}
export interface Drawing {
  id: string;
  shape: First;
  /**
   * The tool it was drawn with, where that came after the first eleven. An app from before knows nothing of it and draws `shape`, which is the one that
   * says the least wrong: an extended line is a plain line there. So never a new word in `shape`: an older app fails on it.
   */
  as?: string;
  at: readonly Spot[];
  /** A line by hand: its points within the box that `at` holds (`stroke.ts`). */
  run?: string;
  ink?: string;
  words?: string;
  locked?: boolean;
  /** Not drawn and not grabbed, until somebody shows it again. */
  hidden?: boolean;
  /** How its lines run, and how wide they are. Without it: solid, 1. */
  dash?: 'solid' | 'dash' | 'dot';
  wide?: 1 | 2 | 3;
  /** Around a VWAP: how many standard deviations on each side have a line. */
  bands?: number;
}
/** How a tool is kept: as the older shape (`of`) for an app that doesn't know it. */
export interface Tool {
  shape: Shape;
  name: string;
  spots: number;
  icon: string;
  group: 'Lines' | 'Areas' | 'Measure' | 'Plan a trade';
  of?: First;
  /** With Alt held, while the chart has the keyboard. */
  key?: string;
}
export const SHAPES: readonly Tool[] = [
  { shape: 'line', name: 'Trend line', spots: 2, icon: 'M5 19 19 5M3 21l2-2M21 3l-2 2', group: 'Lines', key: 'T' },
  { shape: 'ray', name: 'Ray', spots: 2, icon: 'M4 18 21 7M4 18h.01M12 13h.01', group: 'Lines' },
  { shape: 'extended', name: 'Extended line', spots: 2, icon: 'M2 20 22 4M8 15h.01M16 9h.01', group: 'Lines', of: 'line' },
  { shape: 'level', name: 'Level', spots: 1, icon: 'M3 12h18M8 12h.01', group: 'Lines', key: 'H' },
  {
    shape: 'hray',
    name: 'Horizontal ray',
    spots: 1,
    icon: 'M5 12h17M3 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    group: 'Lines',
    of: 'ray',
    key: 'J',
  },
  { shape: 'vertical', name: 'Vertical line', spots: 1, icon: 'M12 2v20M12 9h.01', group: 'Lines', of: 'line', key: 'V' },
  { shape: 'channel', name: 'Channel', spots: 3, icon: 'M3 14 17 4M7 20 21 10', group: 'Lines' },
  {
    shape: 'pitchfork',
    name: 'Pitchfork',
    spots: 3,
    icon: 'M3 12h18M8 6h13M8 18h13M8 6v12',
    group: 'Lines',
    of: 'line',
  },
  {
    shape: 'brush',
    name: 'Brush',
    spots: 2,
    icon: 'M3 17c3-9 6-9 7-4s3 5 5 0 3-7 6-6',
    group: 'Lines',
    of: 'line',
  },
  { shape: 'box', name: 'Box', spots: 2, icon: 'M4 6h16v12H4z', group: 'Areas' },
  { shape: 'fib', name: 'Fibonacci', spots: 2, icon: 'M3 4h18M3 10h18M3 14h18M3 20h18', group: 'Areas', key: 'F' },
  { shape: 'extension', name: 'Fib extension', spots: 3, icon: 'M3 21l5-9 4 5M12 17h9M12 11h9M12 4h9', group: 'Areas', of: 'line' },
  { shape: 'text', name: 'Text', spots: 1, icon: 'M5 6V4h14v2M12 4v16M9 20h6', group: 'Areas' },
  { shape: 'measure', name: 'Measure', spots: 2, icon: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4', group: 'Measure' },
  { shape: 'prices', name: 'Price range', spots: 2, icon: 'M4 3h16M4 21h16M12 7v10M9 9.500l3-3 3 3', group: 'Measure', of: 'measure' },
  { shape: 'dates', name: 'Date range', spots: 2, icon: 'M3 4v16M21 4v16M7 12h10M14.500 9l3 3-3 3', group: 'Measure', of: 'measure' },
  { shape: 'profile', name: 'Volume profile', spots: 2, icon: 'M4 3v18M4 6h6M4 10h15M4 14h10M4 18h4', group: 'Measure' },
  {
    shape: 'vwap',
    name: 'VWAP from a candle',
    spots: 1,
    icon: 'M5 20V4M5 16c5 0 5-7 9-7s4 3 7 2M5 16h.01',
    group: 'Measure',
    of: 'line',
  },
  { shape: 'long', name: 'Long position', spots: 1, icon: 'M4 4h16v10H4zM4 14h16v5H4zM12 11V7m-2 2 2-2 2 2', group: 'Plan a trade' },
  { shape: 'short', name: 'Short position', spots: 1, icon: 'M4 5h16v5H4zM4 10h16v10H4zM12 13v4m-2-2 2 2 2-2', group: 'Plan a trade' },
];
export const toolOf = (shape: string | null | undefined): Tool | undefined => SHAPES.find((s) => s.shape === shape);
/** What a drawing is. One that a newer app drew with a tool this one doesn't know is the older shape it was kept as. */
export const kindOf = (d: Drawing): Shape => (d.as && toolOf(d.as) ? (d.as as Shape) : d.shape);
/** A VWAP from a candle somebody picked (`anchors.ts`). */
export const isAnchor = (d: Drawing): boolean => kindOf(d) === 'vwap';
export const spotsOf = (shape: Shape): number => toolOf(shape)?.spots ?? 2;
/** A new one, as it is kept. */
export const begun = (id: string, shape: Shape, at: readonly Spot[]): Drawing => {
  const of = toolOf(shape)?.of;
  return of ? { id, shape: of, as: shape, at: placed(shape, at) } : { id, shape: shape as First, at };
};
export const LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];

/** Where a spot stands on the screen, and the frame it may fill. */
export interface Paper {
  x(t: Time): number;
  y(p: number): number;
  /** Where the candle that opens then begins, and not its middle. */
  edge(t: Time): number;
  /** What was traded in the time that is drawn. */
  profile(d: Drawing): Profile | null;
  /** The average price since the candle it stands on. Null: no candles from then. */
  vwap(d: Drawing): Run | null;
  /** Where the middle of a candle stands, and which one stands somewhere. */
  at(place: number): number;
  place(x: number): number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export type P = readonly [number, number];
export function onPaper(d: Drawing, s: Paper): P[] {
  const kind = kindOf(d);
  if (kind === 'vwap') {
    // Its price is worked out, and nobody can take it where its first candle isn't on the chart.
    const run = s.vwap(d);
    return [run && !run.before ? [s.at(run.start), s.y(run.mean[run.start] as number)] : [-1e4, -1e4]];
  }
  // One press made them, and only that one is an end. What stands behind it is for an older app.
  if (kind === 'hray' || kind === 'vertical')
    return d.at.slice(0, 1).map((a) => [s.x(a.t), kind === 'hray' ? s.y(a.p) : (s.top + s.bottom) / 2]);
  if (kind === 'brush') return strokeOn(d, s);
  if (d.shape !== 'profile') return d.at.map((a) => [s.x(a.t), s.y(a.p)]);
  // A time and no price: its ends stand on the price at which most was traded.
  const its = s.profile(d);
  return d.at.map((a) => [s.edge(a.t), s.y((its && counts()?.pricesOf(its).poc) ?? a.p)]);
}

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
  const kind = kindOf(d);
  if (kind === 'brush' && !strokeIn(d, s, px - near, py - near, px + near, py + near)) return null;
  const c = onPaper(d, s);
  // A line by hand has no ends to pull: wherever it is taken, all of it comes along.
  if (kind === 'brush') return c.some((a, i) => i > 0 && fromLine(px, py, c[i - 1] as P, a) < near) ? 'body' : null;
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
  if (isAnchor(d)) return (counts()?.lineAt(d, s, px, py, near) ?? null) === null ? null : 'body';
  const added = gripsTool(d, kind, px, py, c, s, near);
  if (added !== undefined) return added;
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
    case 'profile': {
      const its = s.profile(d),
        [y0, y1] = its ? [s.y(its.low + its.size * its.rows.length), s.y(its.low)] : [a[1], a[1]];
      return fromLine(px, py, a, b) < near ||
        ((Math.abs(px - a[0]) < near || Math.abs(px - b[0]) < near) && py > y0 - near && py < y1 + near)
        ? 'body'
        : null;
    }
    case 'measure':
      return inside(a[0], a[1], b[0], b[1]) ? 'body' : null;
    default: {
      const ys = c.map((q) => q[1]);
      return inside(a[0], Math.min(...ys), b[0], Math.max(...ys)) ? 'body' : null;
    }
  }
}
/** A VWAP is moved by its start alone: who pulls its line moves the chart, as everywhere beside a drawing. */
export const movesBy = (d: Drawing, grip: Grip): boolean => !d.locked && (!isAnchor(d) || grip !== 'body');
/** The same drawing with one end, or all of it, somewhere else. */
export function moved(d: Drawing, grip: Grip, from: Spot, to: Spot, snap: (p: number) => number): Drawing {
  const dt = to.t - from.t,
    dp = to.p - from.p;
  const added = movedTool(d, kindOf(d), grip, from, to, snap);
  if (added) return added;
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
/** A name nothing else has. Never made from the time: two tabs can ask in the same moment, and some browsers tell the time in steps of 100 ms. */
export const newId = (): string => 'd' + crypto.getRandomValues(new Uint32Array(2)).join('-');

export type Drawings = readonly Drawing[];
export const NONE: Drawings = [];
/** One drawing before and after a hand: without `was` it was drawn, without `is` it was removed. `n`: its place in the list. */
interface Change {
  n: number;
  was: Drawing | undefined;
  is: Drawing | undefined;
}
type Step = readonly Change[];
/** `n`: when it was done, or undone. */
type Done = { readonly n: number; readonly step: Step };
interface Steps {
  readonly back: Done[];
  ahead: Done[];
  /** When something new was done last. */
  fresh: number;
}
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
      const keys = ([...new Set([...Object.keys(was), ...Object.keys(is)])] as (keyof Drawing)[]).filter((k) => !sameValue(was[k], is[k]));
      all[i] = Object.assign({ ...now }, ...keys.map((k) => ({ [k]: is[k] }))) as Drawing;
    }
  }
  return between(to, all).length ? all : to;
}
/**
 * Undo and redo for what is drawn. The steps belong to the list that stands now, which every chart of a market shares, and to no chart. So they go on
 * in whichever chart is pressed, and never reach another market or another person. A step is what one hand here changed, so what another tab drew stays.
 */
const stepsOf = new WeakMap<Drawings, Steps>();
function goesOn(steps: Steps, from: Drawings, to: Drawings): Drawings {
  stepsOf.delete(from);
  stepsOf.set(to, steps);
  return to;
}
/** `after` has to be a list of its own: an empty one that several markets start from would share their steps. */
export function did(before: Drawings, after: Drawings): void {
  const steps = stepsOf.get(before) ?? { back: [], ahead: [], fresh: 0 };
  steps.fresh = nth();
  steps.back.push({ n: steps.fresh, step: between(before, after) });
  if (steps.back.length > 100) steps.back.shift();
  steps.ahead = [];
  goesOn(steps, before, after);
}
/** When the step was done that would come next, and the last new one. 0: none. */
export const nextOf = (now: Drawings, way: 'back' | 'ahead'): number => stepsOf.get(now)?.[way].at(-1)?.n ?? 0;
export const freshOf = (now: Drawings): number => stepsOf.get(now)?.fresh ?? 0;
/** The list one step back, or one ahead. Undefined: there is none. A step on what another tab removed since is passed over. */
export function stepFrom(now: Drawings, way: 'back' | 'ahead'): Drawings | undefined {
  const steps = stepsOf.get(now),
    back = way === 'back';
  if (!steps?.[way].length) return undefined;
  for (let step = steps[way].pop()?.step; step; step = steps[way].pop()?.step) {
    const next = done(back ? turned(step) : step, now);
    if (next === now) continue;
    const made = between(now, next);
    steps[back ? 'ahead' : 'back'].push({ n: nth(), step: back ? turned(made) : made });
    return goesOn(steps, now, next);
  }
  return now;
}

/** A change: the name of the tab where it was made, and which one it was there. */
type Mark = readonly [tab: string, n: number];
/** What whoever saved a list had seen of each tab, and for each drawing the change that drew it and the last one made to it. */
interface Told {
  readonly seen: Readonly<Record<string, number>>;
  readonly by: Readonly<Record<string, readonly [drawn: Mark, last: Mark]>>;
}
interface Open extends Told {
  readonly list: Drawings;
}
/**
 * What the browser holds. The last entry is no drawing, it is what `Told` says. So two saves that didn't know of each other are joined exactly, whichever
 * page does it and however late: a drawing that is missing in one of them was removed there if that one had seen it, and else it wasn't known there. It
 * stands in the list and not beside it, because two saves could mix. A page from before keeps it as a line far away.
 */
export type Kept = Drawing & { readonly told?: Told };
const opened = new WeakMap<readonly Kept[], Open>();
export function openKept(kept: readonly Kept[]): Open {
  const known = opened.get(kept),
    told = known ? undefined : kept.findLast((d) => d.told)?.told,
    one = known ?? { list: told ? kept.filter((d) => !d.told) : kept, seen: told?.seen ?? {}, by: told?.by ?? {} };
  if (!known) opened.set(kept, one);
  return one;
}
const saw = ({ seen }: Told, [tab, n]: Mark): boolean => (seen[tab] ?? 0) >= n;
/** Both, as if whoever saved each had known the other. `b` itself where it knew all of `a`. */
function joined(a: Open, b: Open): Open {
  const marks = Object.entries(a.seen);
  if (marks.every((one) => saw(b, one))) return b;
  const by: Record<string, readonly [Mark, Mark]> = {},
    seen = { ...b.seen };
  for (const [tab, n] of marks) seen[tab] = Math.max(n, seen[tab] ?? 0);
  const list = b.list.flatMap((d) => {
    const [mine, my, its] = [has(a.list, d.id), a.by[d.id], b.by[d.id]];
    if (!mine && its && saw(a, its[0])) return [];
    // Changed in both without knowing: every page has to choose the same one.
    const keeps = mine && my && its && !saw(b, my[1]) && (saw(a, its[1]) || `${my[1]}` > `${its[1]}`),
      mark = keeps ? my : its;
    if (mark) by[d.id] = mark;
    return [keeps ? mine : d];
  });
  a.list.forEach((d, n) => {
    const my = a.by[d.id];
    if (!my || has(b.list, d.id) || saw(b, my[0])) return;
    by[d.id] = my;
    list.splice(n, 0, d);
  });
  return { list, seen, by };
}
const FAR: Spot = { t: 0, p: 1 };
/** Where they are kept. `look` takes in what the browser has by now, and gives back what the event says was saved, if that was here. */
export interface Shelf {
  read(): Known<Drawings>;
  set(next: Drawings): void;
  look?(told?: StorageEvent): unknown;
}
const names = new WeakMap<Shelf, { me: string; n: number }>();
/** One market's drawings for every chart of this page, together with what the other tabs of this browser do to them. */
export function together(shelf: Shelf) {
  const tab = names.get(shelf) ?? { me: newId(), n: 0 },
    now = (): readonly Kept[] => {
      const is = shelf.read();
      return 'value' in is ? is.value : NONE;
    };
  names.set(shelf, tab);
  const save = (one: Open): void => {
    const { list, seen, by } = one,
      kept: Kept[] = [...list, { id: 'told', shape: 'line', at: [FAR, FAR], told: { seen, by } }];
    opened.set(kept, one);
    shelf.set(kept);
  };
  return {
    /** A hand here made this of what stood. */
    keep(list: Drawings): void {
      const was = openKept(now()),
        mark: Mark = [tab.me, ++tab.n],
        others = Object.entries(was.seen).filter(([name]) => name !== tab.me);
      save({
        list,
        seen: Object.fromEntries([...others.slice(-99), mark]),
        by: Object.fromEntries(
          list.flatMap((d) => {
            const before = has(was.list, d.id),
              its = was.by[d.id];
            return before && sameValue(before, d) ? (its ? [[d.id, its]] : []) : [[d.id, [(before && its?.[0]) ?? mark, mark]]];
          }),
        ),
      });
    },
    /** What stands by now, with what the event says too: this page may have written over it without knowing, and its tab may be closed. */
    latest(e?: StorageEvent): Drawings {
      const was = openKept(now()),
        told = shelf.look?.(e) as readonly Kept[] | undefined,
        kept = now(),
        is = openKept(kept);
      let next = kept === NONE ? is : joined(was, is);
      if (told) next = joined(openKept(told), next);
      const steps = stepsOf.get(was.list);
      if (steps && next.list !== NONE) goesOn(steps, was.list, next.list);
      if (next !== is) save(next);
      return next.list;
    },
  };
}
