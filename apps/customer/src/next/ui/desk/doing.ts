let last = 0;
/** What was done after what, across everything that can be undone: the clock can say one time twice. */
export const nth = (): number => ++last;
export type Way = 'back' | 'ahead';
/** One place that remembers what was done on a chart. The chart asks each of them and takes the newest. */
export interface Steps {
  /** When the next step that way was done, or undone. 0: there is none. */
  next(way: Way): number;
  /** When something new was done last. What was undone before that is gone. */
  fresh(): number;
  /** Goes that step and says what came or went. Null: nothing was left of it. */
  go(way: Way): string | null;
  /** Where the desk says what just happened. */
  tell?(words: string): void;
}
/** Whose step comes next. Undefined: there is none that way. */
export function newestOf<S extends Pick<Steps, 'next' | 'fresh'>>(all: readonly S[], way: Way): S | undefined {
  let newest: S | undefined,
    n = way === 'ahead' ? Math.max(0, ...all.map((s) => s.fresh())) : 0;
  for (const s of all) {
    const at = s.next(way);
    if (at > n) [newest, n] = [s, at];
  }
  return newest;
}
/** One step over all of them, in the order it was done. Null: there was none. */
export function goes(all: readonly Steps[], way: Way): string | null {
  for (;;) {
    const newest = newestOf(all, way);
    if (!newest) return null;
    const words = newest.go(way);
    if (words) return words;
  }
}
/** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y. By the letter: on a German keyboard Z and Y stand in each other's place. Cmd+Y belongs to the browser. */
export function historyWay(e: {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
}): Way | null {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : (e.code ?? '').slice(3).toLowerCase();
  if (letter === 'z') return e.shiftKey ? 'ahead' : 'back';
  return letter === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey ? 'ahead' : null;
}
