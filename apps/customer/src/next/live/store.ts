import { share } from '../../shared/same-answer';
import type { Known, Live, Time } from '../plug';

/** Something that has a value now and says when it changes. `read` returns the same object until then. */
export interface Store<T> {
  read(): T;
  watch(onChange: () => void): () => void;
}

export type Get = <U>(one: Store<U>) => U;

/**
 * One look at the figures: from the first question until its answer is there nothing else runs, so nothing can change. A figure that was checked in
 * this look is not checked again, however many others are made from it: without that a look went down every way to every read, and there are thousands
 * of ways. Whatever changes in the middle of a look says so (`stirred`), and from there on everything is checked anew.
 */
let look = 0;
let deep = 0;
export const stirred = (): void => void (look += 1);
function looking<T>(work: () => T): T {
  if (deep === 0) stirred();
  deep += 1;
  try {
    return work();
  } finally {
    deep -= 1;
  }
}
/** What each figure does when something it is made from tells it. `same`: a figure told it, so it is about the look that goes on. */
const followers = new WeakSet<(same?: boolean) => void>();

/**
 * A value worked out from other stores. It watches what `work` asked for the last time, so what it reads may depend on
 * what it read: first who is signed in, then that person's wallet, then the wallet's positions.
 */
export function derive<T>(work: (get: Get) => T): Store<T> {
  let made: { value: T; from: Map<Store<unknown>, unknown> } | null = null;
  /** The look in which `made` was last found to be true. */
  let checked = -1;
  /** The value changed and its watchers haven't heard yet: somebody else can read it first, so `made` can't tell. */
  let owed = false;
  const watchers = new Set<() => void>();
  const links = new Map<Store<unknown>, () => void>();

  const holds = (): boolean => {
    if (!made) return false;
    for (const [one, seen] of made.from) if (one.read() !== seen) return false;
    return true;
  };
  const check = (): T => {
    const at = look;
    if (made && holds()) {
      checked = at;
      return made.value;
    }
    const from = new Map<Store<unknown>, unknown>();
    const value = work((one) => {
      if (!from.has(one)) from.set(one, one.read());
      return from.get(one) as ReturnType<typeof one.read>;
    });
    const next = made ? (share(made.value, value) as T) : value;
    owed ||= made !== null && next !== made.value;
    made = { value: next, from };
    checked = at;
    if (watchers.size > 0) link(from);
    return made.value;
  };
  const read = (): T => (made && deep > 0 && checked === look ? made.value : looking(check));
  const link = (from: ReadonlyMap<Store<unknown>, unknown>) => {
    // the new ones first: two that share a read keep it going
    for (const one of from.keys()) {
      if (links.has(one)) continue;
      links.set(one, one.watch(changed));
      // a read that begins here may have its answer from before at once
      stirred();
    }
    for (const [one, unlink] of links)
      if (!from.has(one)) {
        links.delete(one);
        unlink();
      }
  };
  const changed = (same = false) => {
    if (watchers.size === 0) return;
    if (!same) stirred();
    looking(() => {
      read();
      if (!owed) return;
      owed = false;
      for (const watcher of watchers) watcher();
    });
  };
  followers.add(changed);

  return {
    read,
    watch(onChange) {
      const own = followers.has(onChange) ? () => (onChange as (same: boolean) => void)(true) : () => onChange();
      watchers.add(own);
      if (watchers.size === 1) {
        read();
        owed = false;
        if (made) link(made.from);
      }
      return () => {
        watchers.delete(own);
        if (watchers.size > 0) return;
        for (const unlink of links.values()) unlink();
        links.clear();
      };
    },
  };
}

/**
 * The same, and what it reads goes on for a while after the last one who watched has left: for an answer that the next screen asks for again, so that
 * the way there doesn't begin every read from nothing.
 */
export function lingering<T>(one: Store<T>, forMs: number): Store<T> {
  let [watching, stop]: [number, (() => void) | null] = [0, null];
  let ends: ReturnType<typeof setTimeout> | undefined;
  return {
    read: one.read,
    watch(onChange) {
      clearTimeout(ends);
      watching += 1;
      stop ??= one.watch(() => undefined);
      const own = one.watch(onChange);
      let gone = false;
      return () => {
        if (gone) return;
        gone = true;
        own();
        watching -= 1;
        if (watching > 0) return;
        clearTimeout(ends);
        ends = setTimeout(() => {
          stop?.();
          stop = null;
        }, forMs);
      };
    },
  };
}

/** Works something out again only when a part of what it is made from is another one: for a list of months, asked for at every new price. */
export function kept<F extends object, R>(work: (from: F) => R): (from: F) => R {
  let last: { readonly from: [string, unknown][]; readonly is: R } | null = null;
  return (from) => {
    const parts = Object.entries(from);
    const was = last?.from;
    if (!last || was?.length !== parts.length || parts.some(([key, one], at) => was[at]?.[0] !== key || !Object.is(one, was[at]?.[1])))
      // the rows that stayed what they were stay the same objects, so that whoever compares the two lists is done at once
      last = { from: parts, is: share(last?.is, work(from)) as R };
    return last.is;
  };
}

/** Works something out once for each object it is made from, and forgets it with that object. For what an object says that never changes. */
export function perObject<K extends object, R>(work: (of: K) => R): (of: K) => R {
  const made = new WeakMap<K, { readonly is: R }>();
  return (of) => {
    const known = made.get(of);
    if (known) return known.is;
    const one = { is: work(of) };
    made.set(of, one);
    return one.is;
  };
}

/** One of a kind for each key, so that everybody who asks for the same market or wallet shares it. */
export function perKey<T>(make: (key: string) => T): (key: string) => T {
  const kept = new Map<string, T>();
  return (key) => {
    const known = kept.get(key);
    if (known !== undefined) return known;
    const one = make(key);
    kept.set(key, one);
    return one;
  };
}

/** How many answers that nobody watches any more stay for whoever comes back to them. */
const LATELY = 20;
/** The same for questions that somebody types, of which there is no end: what is watched stays, and of the rest only the last few. */
export function perKeyLately<T extends Store<unknown>>(make: (key: string) => T, most = LATELY): (key: string) => T {
  const kept = new Map<string, { is: T; watched: number }>();
  return (key) => {
    const known = kept.get(key);
    // the one asked for last stands last
    kept.delete(key);
    if (known) {
      kept.set(key, known);
      return known.is;
    }
    const own = make(key);
    const one = { is: own, watched: 0 };
    one.is = {
      ...own,
      watch(onChange) {
        one.watched += 1;
        const off = own.watch(onChange);
        let on = true;
        return () => {
          if (on) one.watched -= 1;
          on = false;
          off();
        };
      },
    };
    const idle = [...kept].filter(([, { watched }]) => watched === 0);
    for (const [old] of idle.slice(0, Math.max(0, idle.length - most + 1))) kept.delete(old);
    kept.set(key, one);
    return one.is;
  };
}

/** What one reading of the services says. `late`: this is the last good answer, and the newest read failed. */
export type Answer<T> = { value: T; at: Time; late?: boolean } | { missing: 'loading' } | { missing: 'unread'; why: string };

export const LOADING = { missing: 'loading' } as const;
export const has = <T>(one: Answer<T>): one is { value: T; at: Time; late?: boolean } => 'value' in one;

/**
 * An answer as a screen gets it. Once there was a good one it never goes away because a read is slow or fails: it stays,
 * as `old`, with the time it was true. `whose` says what it is about (a person's wallet, a market): when that changes,
 * the last answer was about something else and is gone.
 */
export function live<T>(whose: (get: Get) => string, work: (get: Get) => Answer<T>): Live<T> {
  let last: { whose: string; value: T; at: Time } | null = null;
  return derive<Known<T>>((get) => {
    const about = whose(get);
    if (last?.whose !== about) last = null;
    const now = work(get);
    if (has(now)) {
      last = { whose: about, value: now.value, at: now.at };
      return { is: now.late ? 'old' : 'known', value: now.value, at: now.at };
    }
    if (last) return { is: 'old', value: last.value, at: last.at };
    return now.missing === 'loading' ? { is: 'loading' } : { is: 'unknown', why: now.why };
  });
}

/** The same answer, about something worked out from it. */
export function map<T, R>(one: Answer<T>, work: (value: T) => R): Answer<R> {
  return has(one) ? { ...one, value: work(one.value) } : one;
}

/** Several answers as one: the oldest time counts, one late answer makes it late, one missing makes it missing. */
export function all<T extends readonly Answer<unknown>[], R>(
  answers: readonly [...T],
  join: (...values: { [K in keyof T]: T[K] extends Answer<infer V> ? V : never }) => R,
): Answer<R> {
  const values: unknown[] = [];
  let at = Infinity;
  let late = false;
  let loading = false;
  for (const one of answers) {
    if (has(one)) {
      values.push(one.value);
      at = Math.min(at, one.at);
      late ||= one.late === true;
    } else if (one.missing === 'unread') return one;
    else loading = true;
  }
  if (loading) return LOADING;
  return { value: join(...(values as { [K in keyof T]: T[K] extends Answer<infer V> ? V : never })), at, ...(late ? { late } : {}) };
}
