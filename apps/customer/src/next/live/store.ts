import { share } from '../../shared/same-answer';
import type { Known, Live, Time } from '../plug';

/** Something that has a value now and says when it changes. `read` returns the same object until then. */
export interface Store<T> {
  read(): T;
  watch(onChange: () => void): () => void;
}

export type Get = <U>(one: Store<U>) => U;

function unchangedMap(from: ReadonlyMap<Store<unknown>, unknown>): boolean {
  for (const [one, seen] of from) if (one.read() !== seen) return false;
  return true;
}

/** Flat interleaved [store0, seen0, store1, seen1, ...] for zero-allocation iteration in hot read() paths. */
type Sources = readonly unknown[];
function unchangedFlat(sources: Sources): boolean {
  for (let i = 0; i < sources.length; i += 2) {
    if ((sources[i] as Store<unknown>).read() !== sources[i + 1]) return false;
  }
  return true;
}

/** For the `read` of each value that is worked out: the sources below it, and what they said when it came out as `seen`. Null: that isn't known. */
const restsOn = new WeakMap<() => unknown, (seen: unknown) => Sources | null>();
/** Depth of a derived store in the DAG (0 for leaf sources), used to flush diamonds in topological order. */
const depthOf = new WeakMap<() => unknown, () => number>();
/** Internal derive changed callbacks, queued by depth during a wave instead of recursing depth-first. */
interface DeriveTask {
  readonly depth: () => number;
  readonly run: () => void;
}
const deriveTaskOf = new WeakMap<() => void, DeriveTask>();
let flushing = false;
const queuedDerives = new Set<DeriveTask>();
const queuedExternals = new Set<() => void>();

function flushWave(): void {
  if (flushing) return;
  flushing = true;
  try {
    while (queuedDerives.size > 0 || queuedExternals.size > 0) {
      if (queuedDerives.size > 0) {
        let pick: DeriveTask | null = null;
        let best = Infinity;
        for (const task of queuedDerives) {
          const d = task.depth();
          if (d < best) {
            best = d;
            pick = task;
          }
        }
        queuedDerives.delete(pick!);
        pick!.run();
      } else {
        const ext = [...queuedExternals];
        queuedExternals.clear();
        for (const fn of ext) fn();
      }
    }
  } finally {
    flushing = false;
  }
}

/**
 * The sources below all of these. A figure of the account rests on a few of them along hundreds of ways, and at each new price every way was walked to
 * see whether anything had changed. Now each source is asked once. Null: one of them changed in between, so only the whole way can tell.
 */
function sourcesOf(from: ReadonlyMap<Store<unknown>, unknown>): Sources | null {
  if (from.size === 1) {
    for (const [one, seen] of from) {
      const below = restsOn.get(one.read);
      if (!below) return [one, seen];
      return below(seen);
    }
  }
  const seenMap = new Map<Store<unknown>, unknown>();
  for (const [one, seen] of from) {
    const below = restsOn.get(one.read);
    if (!below) {
      if (seenMap.has(one) && seenMap.get(one) !== seen) return null;
      seenMap.set(one, seen);
      continue;
    }
    const its = below(seen);
    if (!its) return null;
    for (let i = 0; i < its.length; i += 2) {
      const source = its[i] as Store<unknown>;
      const said = its[i + 1];
      if (seenMap.has(source) && seenMap.get(source) !== said) return null;
      seenMap.set(source, said);
    }
  }
  const flat: unknown[] = new Array(seenMap.size * 2);
  let idx = 0;
  for (const [source, said] of seenMap) {
    flat[idx++] = source;
    flat[idx++] = said;
  }
  return flat;
}

/**
 * For a judgement over everything somebody has, such as whether their stops hold together on the worst day. It takes longer than all their figures, and at the
 * next price it nearly always says the same. `but`: what it has to hear of at once, such as a trade, a stop or an order. For everything else, which is the
 * prices, it is judged again at most once in `everyMs` while somebody watches. Whoever asks when nobody watches gets it as of now.
 */
export interface Pace {
  readonly everyMs: number;
  readonly but: Store<unknown>;
}

/**
 * A value worked out from other stores. It watches what `work` asked for the last time, so what it reads may depend on
 * what it read: first who is signed in, then that person's wallet, then the wallet's positions.
 */
export function derive<T>(work: (get: Get) => T, pace?: Pace): Store<T> {
  let made: { value: T; from: Map<Store<unknown>, unknown>; sources: Sources | null } | null = null;
  let depth = 1;
  /** The value changed and its watchers haven't heard yet: somebody else can read it first, so `made` can't tell. */
  let owed = false;
  const watchers = new Set<() => void>();
  const links = new Map<Store<unknown>, () => void>();

  let paced: { readonly at: number; readonly but: unknown } | null = null;
  let later: ReturnType<typeof setTimeout> | undefined;
  let hears: (() => void) | null = null;
  /** How long what was judged last still stands. Nought: it is judged again now. */
  const stands = (): number => {
    if (!pace || !paced || !made || watchers.size === 0 || pace.but.read() !== paced.but) return 0;
    const left = paced.at + pace.everyMs - performance.now();
    return left > pace.everyMs ? 0 : Math.max(0, left);
  };

  const read = (): T => {
    if (made && stands() > 0) return made.value;
    if (made) {
      if (made.sources && unchangedFlat(made.sources)) return made.value;
      if (unchangedMap(made.from)) {
        // a source says something else, and what stands on it came out the same
        made.sources = sourcesOf(made.from);
        return made.value;
      }
    }
    const from = new Map<Store<unknown>, unknown>();
    let maxDep = 0;
    const value = work((one) => {
      if (!from.has(one)) {
        from.set(one, one.read());
        const d = depthOf.get(one.read)?.() ?? 0;
        if (d > maxDep) maxDep = d;
      }
      return from.get(one) as ReturnType<typeof one.read>;
    });
    depth = maxDep + 1;
    const next = made ? (share(made.value, value) as T) : value;
    owed ||= made !== null && next !== made.value;
    made = { value: next, from, sources: sourcesOf(from) };
    if (pace) paced = { at: performance.now(), but: pace.but.read() };
    if (watchers.size > 0) link(from);
    return made.value;
  };
  const link = (from: ReadonlyMap<Store<unknown>, unknown>) => {
    // the new ones first: two that share a read keep it going
    for (const one of from.keys()) if (!links.has(one)) links.set(one, one.watch(changed));
    for (const [one, unlink] of links)
      if (!from.has(one)) {
        links.delete(one);
        unlink();
      }
  };
  const step = () => {
    if (watchers.size === 0) return;
    const left = stands();
    if (left > 0) {
      later ??= setTimeout(() => {
        later = undefined;
        changed();
      }, left);
      return;
    }
    read();
    if (!owed) return;
    owed = false;
    for (const watcher of watchers) {
      const task = deriveTaskOf.get(watcher);
      if (task) queuedDerives.add(task);
      else queuedExternals.add(watcher);
    }
  };
  const selfTask: DeriveTask = { depth: () => depth, run: step };
  const changed = () => {
    queuedDerives.add(selfTask);
    flushWave();
  };
  deriveTaskOf.set(changed, selfTask);

  depthOf.set(read, () => depth);
  // one with a pace of its own can say something else than its sources, so whoever stands on it asks it itself
  if (!pace) restsOn.set(read, (seen) => (made && made.value === seen ? made.sources : null));
  return {
    read,
    watch(onChange) {
      const task = deriveTaskOf.get(onChange);
      const own = () => onChange();
      if (task) deriveTaskOf.set(own, task);
      watchers.add(own);
      if (watchers.size === 1) {
        read();
        owed = false;
        if (made) link(made.from);
        if (pace) hears = pace.but.watch(changed);
      }
      return () => {
        watchers.delete(own);
        if (watchers.size > 0) return;
        for (const unlink of links.values()) unlink();
        links.clear();
        hears?.();
        hears = null;
        clearTimeout(later);
        later = undefined;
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

/**
 * Whether that moment has come, and whoever watches hears of it then. For what stands only for a while: nothing else that is read has to change when that
 * while is over, so without this the figure would go on standing.
 */
export const reached = (at: Time): Store<boolean> => ({
  read: () => Date.now() >= at,
  watch(onChange) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      const left = at - Date.now();
      if (left > 0) timer = setTimeout(() => (Date.now() >= at ? onChange() : again()), left);
    };
    again();
    return () => clearTimeout(timer);
  },
});

const unheard = new Set<() => void>();
const listening = new Map<() => void, number>();
function hear() {
  try {
    for (const one of unheard) {
      unheard.delete(one);
      one();
    }
  } finally {
    // one that failed keeps nobody else from hearing it
    if (unheard.size > 0) setTimeout(hear);
  }
}
/**
 * For the parts of one answer, such as the past prices of twenty markets: each part arrives by itself, one right after the other, and whoever counts
 * with all of them hears it once, after the last. Told at each, a sum over years would be done again twenty times before anybody can see it once.
 */
export function toldOnce<T>(one: Store<T>): Store<T> {
  return {
    read: one.read,
    watch(onChange) {
      listening.set(onChange, (listening.get(onChange) ?? 0) + 1);
      const stop = one.watch(() => {
        if (unheard.size === 0) setTimeout(hear);
        unheard.add(onChange);
      });
      let gone = false;
      return () => {
        if (gone) return;
        gone = true;
        stop();
        const left = listening.get(onChange)! - 1;
        if (left > 0) return void listening.set(onChange, left);
        listening.delete(onChange);
        unheard.delete(onChange);
      };
    },
  };
}

/**
 * Works something out again only when a part of what it is made from is another one: for a list of months, asked for at every new price. `sides`: so
 * many who ask with parts of their own keep an answer each, or they would take it from each other at every turn.
 */
export function kept<F extends object, R>(work: (from: F) => R, sides = 1): (from: F) => R {
  let last: readonly { readonly from: [string, unknown][]; readonly is: R }[] = [];
  return (from) => {
    const parts = Object.entries(from);
    const same = last.find(
      ({ from: was }) =>
        was.length === parts.length && parts.every(([key, one], at) => was[at]?.[0] === key && Object.is(one, was[at]?.[1])),
    );
    // the rows that stayed what they were stay the same objects, so that whoever compares the two lists is done at once
    const now = same ?? { from: parts, is: share(last[0]?.is, work(from)) as R };
    if (now !== last[0]) last = [now, ...last.filter((one) => one !== now)].slice(0, sides);
    return now.is;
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

const COMING = { is: 'loading' } as const;
const NOT_HERE = { is: 'unknown', why: 'This didn’t load. Reload the page to try again.' } as const;
/**
 * An answer whose code comes only once somebody watches it, so that no page starts with it. Looking alone fetches nothing. Until the
 * code is here it is loading. When it doesn't come the answer says so, and the next one who watches asks for it again.
 */
export function lazyLive<T>(load: () => Promise<Live<T>>): Live<T> {
  let real: Live<T> | null = null;
  let coming = false;
  let missed = false;
  /** Who watches, and what ends it once the real answer is there. */
  const watchers = new Map<() => void, (() => void) | null>();
  async function fetchIt() {
    coming = true;
    try {
      real = await load();
    } catch (error) {
      missed = true;
      reportError(error);
    }
    coming = false;
    const now = real;
    // as they are now: one that watches anew when it is told isn't told again
    const all = [...watchers.keys()];
    if (now) for (const tell of all) watchers.set(tell, now.watch(tell));
    for (const tell of all) if (watchers.has(tell)) tell();
  }
  return {
    read: () => real?.read() ?? (missed ? NOT_HERE : COMING),
    watch(onChange) {
      // one of its own for each: the same one may watch twice
      const tell = () => onChange();
      watchers.set(tell, real?.watch(tell) ?? null);
      if (!real && !coming) void fetchIt();
      return () => {
        watchers.get(tell)?.();
        watchers.delete(tell);
      };
    },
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

/**
 * What one reading of the services says. `late`: this is the last good answer, and the newest read failed. `over`: what was known before can't be true
 * any more, so it doesn't stay either.
 */
export type Answer<T> =
  { value: T; at: Time; late?: boolean } | { missing: 'loading' } | { missing: 'unread'; why: string; over?: boolean };

export const LOADING = { missing: 'loading' } as const;
export const has = <T>(one: Answer<T>): one is { value: T; at: Time; late?: boolean } => 'value' in one;

/**
 * An answer as a screen gets it. Once there was a good one it never goes away because a read is slow or fails: it stays,
 * as `old`, with the time it was true. `whose` says what it is about (a person's wallet, a market): when that changes,
 * the last answer was about something else and is gone. It also goes where the answer itself says that it is `over`.
 */
export function live<T>(whose: (get: Get) => string, work: (get: Get) => Answer<T>, pace?: Pace): Live<T> {
  let last: { whose: string; value: T; at: Time } | null = null;
  return derive<Known<T>>((get) => {
    const about = whose(get);
    if (last?.whose !== about) last = null;
    const now = work(get);
    if (has(now)) {
      last = { whose: about, value: now.value, at: now.at };
      return { is: now.late ? 'old' : 'known', value: now.value, at: now.at };
    }
    if (now.missing === 'unread' && now.over) last = null;
    if (last) return { is: 'old', value: last.value, at: last.at };
    return now.missing === 'loading' ? { is: 'loading' } : { is: 'unknown', why: now.why };
  }, pace);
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
