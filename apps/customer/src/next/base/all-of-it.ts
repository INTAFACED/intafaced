/** A list that is cut to fit says what it leaves out: the lines that stand there, and one for the others, add up to the figure above them. */
import { abs, add, cmp } from './dec.ts';
import type { Dec } from '../plug.ts';

export interface Cut<T> {
  shown: readonly T[];
  others: readonly T[];
  /** What the others come to. Null when one of them isn't known, because a sum without it would be wrong. */ made: Dec | null;
}
/** The first of `all` in `room` lines. When they don't fit, the last line belongs to the others. */
export function cutTo<T>(all: readonly T[], room: number, made: (one: T) => Dec | null): Cut<T> {
  const fits = all.length <= Math.max(1, room) ? all.length : Math.max(0, room - 1),
    others = all.slice(fits),
    each = others.map(made);
  return { shown: all.slice(0, fits), others, made: each.some((x) => x === null) ? null : add('0', ...(each as Dec[])) };
}
/** The largest first, whichever way they went: a large loss never hides behind small gains. */
export const largestFirst = <T>(all: readonly T[], made: (one: T) => Dec): T[] =>
  [...all].sort((a, b) => cmp(abs(made(b)), abs(made(a))) || cmp(made(b), made(a)));
