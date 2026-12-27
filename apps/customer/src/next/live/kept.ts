import type { Known, Live } from '../plug';
import { cell, type Cell } from './cell';
import { derive, type Get, type Store } from './store';

export interface Scope {
  read(): string | null;
  watch(onChange: () => void): () => void;
}

export interface AccountScopeDeps {
  readonly userId: Store<string | null>;
  readonly owner: (get: Get) => string | null;
  readonly venue: (get: Get) => { readonly id: string; readonly practice?: boolean | undefined } | null;
  /** Persistent account identifier behind the owner address (for example a copy standing), or null while unknown / single-account venue. */
  readonly standing: (get: Get, owner: string) => string | null;
  /** Copy standing from the copy service when the venue read has not reported one yet. */
  readonly copyAccount?: (get: Get) => string | null;
}

/**
 * Persistent browser-storage scope for one trading account: user, wallet, venue, and (where copies exist) which account stands behind it.
 * Null while signed out, without a wallet, or before the venue / copy standing is known so nothing leaks across accounts.
 */
export function accountScope({ userId, owner, venue, standing, copyAccount }: AccountScopeDeps): Store<string | null> {
  return derive((get): string | null => {
    const user = get(userId);
    const address = owner(get);
    const up = venue(get);
    if (user === null || address === null || up === null) return null;
    const who = address.toLowerCase();
    const heard = standing(get, who);
    if (up.practice) {
      const account = heard ?? copyAccount?.(get) ?? null;
      return account === null ? null : `${user}:${who}:${up.id}:${account}`;
    }
    return `${user}:${who}:${up.id}:${heard ?? 'own'}`;
  });
}

/** What a person set up, kept in this browser under their own name until a service keeps it. */
export function keeper(who: Scope, { visitor = true }: { readonly visitor?: boolean } = {}) {
  return function kept<T>(name: string, first: T): Live<T> & { set(next: T): void; again(): void } {
    const all = new Map<string, Cell<T>>();
    const empty: Known<T> = { is: 'known', value: first, at: 0 };
    const keyOf = (): string | null => {
      const id = who.read();
      if (id === null) return visitor ? `intafaced.next.visitor.${name}` : null;
      return `intafaced.next.${id}.${name}`;
    };
    const mine = (): Cell<T> | null => {
      const key = keyOf();
      if (key === null) return null;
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
      read: () => mine()?.read() ?? empty,
      watch(onChange) {
        let stop = mine()?.watch(onChange);
        const other = who.watch(() => {
          stop?.();
          stop = mine()?.watch(onChange);
          onChange();
        });
        return () => {
          stop?.();
          other();
        };
      },
      set(next) {
        const key = keyOf();
        const one = mine();
        if (key === null || one === null) return;
        one.set({ is: 'known', value: next, at: Date.now() });
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // it holds for this page
        }
      },
      again() {
        const key = keyOf();
        const one = mine();
        if (key === null || one === null) return;
        try {
          const was = localStorage.getItem(key);
          const now = was === null ? first : (JSON.parse(was) as T);
          const known = one.read();
          if (!('value' in known) || JSON.stringify(known.value) !== JSON.stringify(now))
            one.set({ is: 'known', value: now, at: Date.now() });
        } catch {
          // unreadable: what this page holds stands
        }
      },
    };
  };
}
