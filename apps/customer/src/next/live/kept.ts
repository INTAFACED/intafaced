import type { Live } from '../plug';
import { cell, type Cell } from './cell';

/** What a person set up, kept in this browser under their own name until a service keeps it. */
export function keeper(who: { read(): string | null; watch(onChange: () => void): () => void }) {
  return function kept<T>(name: string, first: T): Live<T> & { set(next: T): void } {
    const all = new Map<string, Cell<T>>();
    const keyOf = () => `intafaced.next.${who.read() ?? 'visitor'}.${name}`;
    const mine = () => {
      const key = keyOf();
      const known = all.get(key);
      if (known) return known;
      let start = first;
      try {
        const was = localStorage.getItem(key);
        if (was !== null) start = JSON.parse(was) as T;
      } catch {
        // unreadable: the first value stands
      }
      const now = cell<T>({ is: 'known', value: start, at: Date.now() });
      all.set(key, now);
      return now;
    };
    return {
      read: () => mine().read(),
      watch(onChange) {
        let stop = mine().watch(onChange);
        const other = who.watch(() => {
          stop();
          stop = mine().watch(onChange);
          onChange();
        });
        return () => {
          stop();
          other();
        };
      },
      set(next) {
        mine().set({ is: 'known', value: next, at: Date.now() });
        try {
          localStorage.setItem(keyOf(), JSON.stringify(next));
        } catch {
          // it holds for this page
        }
      },
    };
  };
}
