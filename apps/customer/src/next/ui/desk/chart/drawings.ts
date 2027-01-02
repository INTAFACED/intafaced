/** Drawings: where they stand (a time and a price, so they are the same on every interval), what they look like, how they are grabbed. */
import { sameValue } from '../../../base/known.ts';
import { nth } from '../doing.ts';
import type { Known, Time } from '../../../plug.ts';
import { TOOLS } from './tools/index.ts';
import { type Grip, type P, type Paper, shifted } from './tools/geometry.ts';
import type { Tool as Any } from './tools/tool.ts';

export type { Grip, P, Paper } from './tools/geometry.ts';
/** What every version of the app can draw. */
export type First = 'line' | 'ray' | 'level' | 'channel' | 'box' | 'fib' | 'measure' | 'text' | 'long' | 'short' | 'profile';
export type Shape = (typeof TOOLS)[number]['shape'];
export type Tool = Any<Shape>;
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
export const SHAPES: readonly Tool[] = TOOLS;
export const toolOf = (shape: string | null | undefined): Tool | undefined => SHAPES.find((s) => s.shape === shape);
/** What a drawing is. One that a newer app drew with a tool this one doesn't know is the older shape it was kept as. */
export const kindOf = (d: Drawing): Shape => (d.as && toolOf(d.as) ? (d.as as Shape) : d.shape);
/** The tool it was drawn with. */
export const toolFor = (d: Drawing): Tool => toolOf(kindOf(d)) ?? TOOLS[0];
/** A VWAP from a candle somebody picked (`anchors.ts`). */
export const isAnchor = (d: Drawing): boolean => kindOf(d) === 'vwap';
export const spotsOf = (shape: Shape): number => toolOf(shape)?.spots ?? 2;
/** A new one, as it is kept. */
export const begun = (id: string, shape: Shape, at: readonly Spot[]): Drawing => {
  const { of, placed } = toolOf(shape) as Tool,
    first = at[0];
  return of ? { id, shape: of, as: shape, at: first && placed ? placed(first) : at } : { id, shape: shape as First, at };
};

export const onPaper = (d: Drawing, s: Paper): P[] => toolFor(d).points?.(d, s) ?? d.at.map((a) => [s.x(a.t), s.y(a.p)]);
/** What of it lies under the pointer: one of its ends, or its body. Null: nothing. */
export function grips(d: Drawing, px: number, py: number, s: Paper, near = 6): Grip | null {
  const { near: lies, end, body } = toolFor(d);
  if (lies && !lies(d, s, px - near, py - near, px + near, py + near)) return null;
  const c = onPaper(d, s);
  for (let i = c.length - 1; i >= 0 && end !== false; i--) {
    const [x, y] = c[i] as P;
    if (end ? end(i, px, py, c, near, d) : Math.hypot(px - x, py - y) < near + 2) return i;
  }
  return body(px, py, c, near, d, s) ? 'body' : null;
}
/** A VWAP is moved by its start alone: who pulls its line moves the chart, as everywhere beside a drawing. */
export const movesBy = (d: Drawing, grip: Grip): boolean => !d.locked && (!isAnchor(d) || grip !== 'body');
/** The same drawing with one end, or all of it, somewhere else. */
export const moved = (d: Drawing, grip: Grip, from: Spot, to: Spot, snap: (p: number) => number): Drawing =>
  toolFor(d).moves?.(d, grip, from, to, snap) ?? {
    ...d,
    at: grip === 'body' ? shifted(d.at, from, to, snap) : d.at.map((a, i) => (i === grip ? { t: to.t, p: snap(to.p) } : a)),
  };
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
/** When the step was done that would come next, and the last new one. 0: none. One on what another tab removed since is none, as in `stepFrom`. */
export const nextOf = (now: Drawings, way: 'back' | 'ahead'): number =>
  stepsOf.get(now)?.[way].findLast(({ step }) => done(way === 'back' ? turned(step) : step, now) !== now)?.n ?? 0;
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
