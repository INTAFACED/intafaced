/**
 * The public lists every room begins with, the markets and their prices, kept on this device as they were last read. After a reload they stand at once,
 * `late` and with their time, until the newest are here. Before, one slow answer left Home and Markets with nothing but "The list of markets could not be
 * read" (25 Dec 2026). Nothing in them is about a person. Only for drawing: a review reads its price and its rules anew.
 */
import { keptHere } from '../../shared/kept-here';
import type { Time } from '../plug';
import { derive, has, reached, type Answer, type Store } from './store';

const nameOf = (name: string): string => `intafaced.next.list.${name}`;
/** What is older says too little about the market of now. */
const GOOD_MS = 24 * 3_600_000;
const EVERY_MS = 30_000;

interface Kept<T> {
  readonly value: T;
  readonly at: Time;
}
const writers = new Set<() => void>();

/**
 * `fits`: whether what this device kept still has the form of now. An older version of the app may have written it. `goodMs`: how long it says enough.
 * `packs`: what is written of it, for a list too large to keep whole. It is asked only when something is written.
 */
export function keptList<T>(
  name: string,
  now: Store<Answer<T>>,
  fits: (value: unknown) => T | null,
  { goodMs = GOOD_MS, packs = (value) => value }: { readonly goodMs?: number; readonly packs?: (value: T) => unknown } = {},
): Store<Answer<T>> {
  let last: Kept<T> | null | undefined;
  /** Its time is over while nothing else changes: then it goes by itself. */
  let over: { readonly at: Time; readonly is: Store<boolean> } | null = null;
  let changed = false;
  const read = (): Kept<T> | null => {
    if (last !== undefined) return last;
    last = null;
    try {
      const was = JSON.parse(keptHere.get(nameOf(name)) ?? 'null') as { value?: unknown; at?: unknown } | null;
      const value = was && typeof was.at === 'number' ? fits(was.value) : null;
      if (was && value !== null) last = { value, at: was.at as number };
    } catch {
      // unreadable: then nothing is kept
    }
    return last;
  };
  writers.add(() => {
    if (!changed || !last) return;
    changed = false;
    keptHere.set(nameOf(name), JSON.stringify({ value: packs(last.value), at: last.at }));
  });
  return derive((get) => {
    const one = get(now);
    if (has(one)) {
      if (!one.late && last?.value !== one.value) {
        last = { value: one.value, at: one.at };
        changed = true;
      }
      return one;
    }
    const was = read();
    if (!was) return one;
    if (over?.at !== was.at) over = { at: was.at, is: reached(was.at + goodMs) };
    return get(over.is) ? one : { value: was.value, at: was.at, late: true };
  });
}

export function startListsKept(): () => void {
  const write = () => {
    for (const one of writers) one();
  };
  const hidden = () => {
    if (document.visibilityState === 'hidden') write();
  };
  const timer = setInterval(write, EVERY_MS);
  window.addEventListener('pagehide', write);
  document.addEventListener('visibilitychange', hidden);
  return () => {
    clearInterval(timer);
    window.removeEventListener('pagehide', write);
    document.removeEventListener('visibilitychange', hidden);
    write();
  };
}
