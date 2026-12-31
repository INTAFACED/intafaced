import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Known, Live } from '../plug';
import { cell, type Cell } from './cell';
import { derive, type Get, type Store } from './store';

export interface Scope {
  read(): string | null;
  watch(onChange: () => void): () => void;
  /** Who is signed in, where the scope itself is narrower: it can also be gone for a moment while they stay. Without it the scope is the person. */
  readonly person?: Scope;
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
export function accountScope({ userId, owner, venue, standing, copyAccount }: AccountScopeDeps): Store<string | null> & Scope {
  const scope = derive((get): string | null => {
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
  return { ...scope, person: userId };
}

/** Keep the account details out of notice keys. Only compute a new key when the account changes. */
export function noticeScope(account: Scope): Live<string | null> {
  return derive((get): Known<string | null> => {
    const scope = get(account);
    return { is: 'known', value: scope === null ? null : bytesToHex(keccak_256(utf8ToBytes(`glass:left:${scope}`))), at: 0 };
  });
}

/** Carries what is kept here to the person's account, for the names that follow them (`live/setup`). */
export interface Follow {
  /** Somebody reads this name. `look` takes in what the browser has by now. */
  opened(name: string, look: () => void): void;
  /** What a hand made of `was`, done to what another tab wrote `there` since. */
  onto(name: string, was: unknown, next: unknown, there: unknown): unknown;
  /** The browser took it. */
  wrote(name: string, was: unknown, next: unknown): void;
}

/**
 * What a person set up, kept in this browser under their own name. What follows them to another computer is carried by `follow`. What this page remembers of it goes when they sign out, so
 * whoever signs in next, they themselves too, finds what the browser still has: what a sign-out took out of it doesn't come back from the page.
 */
export function keeper(who: Scope, { visitor = true, follow }: { readonly visitor?: boolean; readonly follow?: Follow } = {}) {
  const person = who.person ?? who,
    forgets: ((now: string | null) => void)[] = [];
  person.watch(() => forgets.forEach((forget) => forget(person.read())));
  /**
   * `set` says whether the browser took it. If not it holds for this page alone. `look`: takes what the browser has by now, because another tab may have
   * written it a moment ago. Until then a page goes on with what it read first. With the browser's event it gives back what that says was written here.
   */
  return function kept<T>(name: string, first: T): Live<T> & { set(next: T): boolean; look(told?: StorageEvent): T | undefined } {
    /** `of` null: a visitor's, which goes from the page like anybody's. `has`: what the browser had when this page read or wrote it last. */
    const all = new Map<string, { readonly of: string | null; readonly is: Cell<T>; has: string | null }>();
    forgets.push((now) => all.forEach(({ of }, key) => of !== now && all.delete(key)));
    const empty: Known<T> = { is: 'known', value: first, at: 0 };
    const keyOf = (): string | null => {
      const id = who.read();
      if (id === null) return visitor ? `intafaced.next.visitor.${name}` : null;
      return `intafaced.next.${id}.${name}`;
    };
    const inBrowser = (key: string): { readonly has: string | null; readonly value: T } => {
      let has: string | null = null;
      try {
        has = localStorage.getItem(key);
        if (has !== null) return { has, value: JSON.parse(has) as T };
      } catch {
        // unreadable: the first value stands
      }
      return { has, value: first };
    };
    const mine = (): Cell<T> | null => {
      const key = keyOf();
      if (key === null) return null;
      const known = all.get(key);
      if (known) return known.is;
      const { has, value } = inBrowser(key),
        now = cell<T>({ is: 'known', value, at: Date.now() });
      all.set(key, { of: person.read(), is: now, has });
      return now;
    };
    const look = (told?: StorageEvent): T | undefined => {
      const key = keyOf(),
        one = mine(),
        known = key === null ? undefined : all.get(key);
      if (key === null || one === null || !known) return undefined;
      const { has, value } = inBrowser(key);
      if (has !== known.has) {
        known.has = has;
        one.set({ is: 'known', value, at: Date.now() });
      }
      try {
        if (told?.key === key && told.newValue) return JSON.parse(told.newValue) as T;
      } catch {
        // unreadable: as if nothing was said
      }
      return undefined;
    };
    follow?.opened(name, () => void look());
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
      set(asked) {
        const key = keyOf();
        const one = mine();
        if (key === null || one === null) return false;
        const before = one.read(),
          was = 'value' in before ? before.value : undefined,
          there = follow && inBrowser(key),
          next =
            follow && there && there.has !== null && there.has !== all.get(key)!.has
              ? (follow.onto(name, was, asked, there.value) as T)
              : asked;
        one.set({ is: 'known', value: next, at: Date.now() });
        try {
          const has = JSON.stringify(next);
          localStorage.setItem(key, has);
          all.get(key)!.has = has;
          follow?.wrote(name, was, asked);
          return true;
        } catch {
          return false;
        }
      },
      look,
    };
  };
}
