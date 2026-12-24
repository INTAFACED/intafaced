import type { Known, Live } from '../plug';
import { stirred } from './store';

export interface Cell<T> extends Live<T> {
  set(next: Known<T>): void;
}

/** One value that lives. It tells only when it really changed, so that a screen draws no more than it has to. */
export function cell<T>(first: Known<T> = { is: 'loading' }): Cell<T> {
  let now = first;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(onChange) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
    set(next) {
      const same = JSON.stringify({ ...now, at: 0 }) === JSON.stringify({ ...next, at: 0 });
      if (same) return;
      now = next;
      stirred();
      for (const tell of watchers) tell();
    },
  };
}
