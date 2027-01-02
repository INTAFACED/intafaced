import { share } from '../../shared/same-answer';
import type { Known, Live, Time } from '../plug';

/** Something that has a value now and says when it changes. `read` returns the same object until then. */
export interface Store<T> {
  read(): T;
  watch(onChange: () => void): () => void;
}

export type Get = <U>(one: Store<U>) => U;

// ---------------------------------------------------------------- as another wallet

/**
 * A wallet of theirs that is looked at as if it were the open one. `home`: what belongs to the person and to no wallet, such as their savings, counts
 * with this one. With every other wallet only what lies in it and in its own trading account does, so that all of them together have it once.
 */
export interface Lens {
  readonly address: string;
  readonly home: boolean;
}
const lenses = new Map<string, Lens>();
/** The same one each time it is asked for: what is worked out through it is kept with it. */
export function lensOn(address: string, home: boolean): Lens {
  const key = `${address} ${home}`;
  const one = lenses.get(key) ?? { address, home };
  lenses.set(key, one);
  return one;
}
/** Null: the open wallet, as every screen but a total over all of them sees it. */
let lens: Lens | null = null;
/** What is being worked out asked which wallet is open. */
let asksOwner = false;
/** Which store says which wallet is open, and how it would say it of another one. */
let opened: { readonly store: Store<unknown>; readonly as: (address: string) => unknown } | null = null;
/** Said once, by the file that reads the wallets. */
export function opensWallet<T>(store: Store<T>, as: (address: string) => T): void {
  const all = new Map<string, T>();
  opened = {
    store: store as Store<unknown>,
    as(address) {
      if (!all.has(address)) all.set(address, as(address));
      return all.get(address)!;
    },
  };
}
/** What a store says, of the wallet that is being looked at. */
export const readNow: Get = (one) => {
  if (one !== opened?.store) return one.read();
  asksOwner = true;
  return (lens ? opened.as(lens.address) : one.read()) as ReturnType<typeof one.read>;
};
/** Does this as if that wallet were the open one, and nothing of it reaches whoever is asking. */
export function through<T>(as: Lens | null, work: () => T): T {
  const [was, asked] = [lens, asksOwner];
  lens = as;
  try {
    return work();
  } finally {
    lens = was;
    asksOwner = asked;
  }
}
export const lensNow = (): Lens | null => lens;
/** Whether what belongs to the person alone counts here. */
export function countsPersonal(): boolean {
  asksOwner = true;
  return lens === null || lens.home;
}
/** What is remembered between two looks, once for each wallet: of one only, two wallets would take it from each other at every price. */
export function perLens<T>(make: () => T): () => T {
  const open = make();
  const others = new Map<Lens, T>();
  return () => {
    if (lens === null) return open;
    if (!others.has(lens)) others.set(lens, make());
    return others.get(lens)!;
  };
}
/** The same store as that wallet sees it, for whoever adds several of them up. */
const seenAs = new WeakMap<Lens, WeakMap<Store<unknown>, Store<unknown>>>();
export function asIn<T>(as: Lens, one: Store<T>): Store<T> {
  const all = seenAs.get(as) ?? new WeakMap<Store<unknown>, Store<unknown>>();
  seenAs.set(as, all);
  const made = (all.get(one) as Store<T> | undefined) ?? {
    read: () => through(as, one.read),
    watch: (onChange: () => void) => through(as, () => one.watch(onChange)),
  };
  all.set(one, made);
  return made;
}

function unchanged(from: ReadonlyMap<Store<unknown>, unknown>): boolean {
  for (const [one, seen] of from) if (readNow(one) !== seen) return false;
  return true;
}

/** Sources, and what each of them said. Two lists and no map: a screen that is drawn walks them hundreds of times, and a list is walked much faster. */
interface Sources {
  readonly ones: readonly Store<unknown>[];
  readonly said: readonly unknown[];
}
function stillSay({ ones, said }: Sources): boolean {
  for (let at = 0; at < ones.length; at += 1) if (readNow(ones[at]!) !== said[at]) return false;
  return true;
}
/** For the `read` of each value that is worked out: the sources below it, and what they said when it came out as `seen`. Null: that isn't known. */
const restsOn = new WeakMap<() => unknown, (seen: unknown) => Sources | null>();
/**
 * The sources below all of these. A figure of the account rests on a few of them along hundreds of ways, and at each new price every way was walked to
 * see whether anything had changed. Now each source is asked once. Null: one of them changed in between, so only the whole way can tell.
 */
function sourcesOf(from: ReadonlyMap<Store<unknown>, unknown>): Sources | null {
  if (from.size === 1) {
    for (const [one, seen] of from) {
      const below = one === opened?.store ? undefined : restsOn.get(one.read);
      if (!below) return { ones: [one], said: [seen] };
      return below(seen);
    }
  }
  // Fast path: when every direct dependency is a leaf store (no upstream restsOn), skip the temporary Map allocation.
  let hasComposite = false;
  for (const one of from.keys()) {
    if (one !== opened?.store && restsOn.has(one.read)) {
      hasComposite = true;
      break;
    }
  }
  if (!hasComposite) {
    const ones: Store<unknown>[] = [];
    const said: unknown[] = [];
    for (const [one, seen] of from) {
      ones.push(one);
      said.push(seen);
    }
    return { ones, said };
  }
  const all = new Map<Store<unknown>, unknown>();
  /** False: it said something else on another way. */
  const add = (one: Store<unknown>, said: unknown): boolean => {
    const before = all.get(one);
    if (before !== undefined || all.has(one)) return before === said;
    all.set(one, said);
    return true;
  };
  for (const [one, seen] of from) {
    // whoever looks through another wallet has to ask for it anew, so this one never stands for what it rests on
    const below = one === opened?.store ? undefined : restsOn.get(one.read);
    if (!below) {
      if (!add(one, seen)) return null;
      continue;
    }
    const its = below(seen);
    if (!its) return null;
    for (let at = 0; at < its.ones.length; at += 1) if (!add(its.ones[at]!, its.said[at])) return null;
  }
  return { ones: [...all.keys()], said: [...all.values()] };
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

interface Cell<T> extends Store<T> {
  /** The sources below what came out as `seen`. */
  sources(seen: unknown): Sources | null;
  hangs(): boolean | null;
  /** Told once it does hang on the wallet, which it hadn't before. Gives back how to hear nothing more. */
  onHangs(tell: () => void): () => void;
}
/** One value, as it is with one wallet open. */
function cellOf<T>(own: Lens | null, work: (get: Get) => T, pace: Pace | undefined): Cell<T> {
  /** Whether it is another value with another wallet open. Null: it was never worked out. */
  let hangs: boolean | null = null;
  const hearHangs = new Set<() => void>();
  let made: { value: T; from: Map<Store<unknown>, unknown>; sources: Sources | null } | null = null;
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

  const fresh = (): T => {
    if (made && stands() > 0) return made.value;
    if (made) {
      if (made.sources && stillSay(made.sources)) return made.value;
      if (unchanged(made.from)) {
        // a source says something else, and what stands on it came out the same
        made.sources = sourcesOf(made.from);
        return made.value;
      }
    }
    const from = new Map<Store<unknown>, unknown>();
    asksOwner = false;
    const value = work((one) => {
      if (!from.has(one)) from.set(one, readNow(one));
      return from.get(one) as ReturnType<typeof one.read>;
    });
    const began = asksOwner && hangs === false;
    hangs = asksOwner;
    if (began) for (const tell of hearHangs) tell();
    const next = made ? (share(made.value, value) as T) : value;
    owed ||= made !== null && next !== made.value;
    made = { value: next, from, sources: sourcesOf(from) };
    if (pace) paced = { at: performance.now(), but: pace.but.read() };
    if (watchers.size > 0) link(from);
    return made.value;
  };
  const read = (): T => {
    const [was, asked] = [lens, asksOwner];
    lens = own;
    try {
      return fresh();
    } finally {
      lens = was;
      asksOwner = asked || hangs === true;
    }
  };
  const link = (from: ReadonlyMap<Store<unknown>, unknown>) => {
    // Common case: every dependency key is already linked and the count matches — skip the delete pass.
    let added = false;
    for (const one of from.keys()) {
      if (!links.has(one)) {
        links.set(one, one.watch(changed));
        added = true;
      }
    }
    if (!added && links.size === from.size) return;
    for (const [one, unlink] of links)
      if (!from.has(one)) {
        links.delete(one);
        unlink();
      }
  };
  const changed = () => {
    if (watchers.size === 0) return;
    const left = pace ? through(own, stands) : 0;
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
    // whoever hears of it looks at their own wallet, whichever one this is about
    through(null, () => {
      for (const watcher of watchers) watcher();
    });
  };

  return {
    read,
    sources: (seen) => (made && made.value === seen ? made.sources : null),
    hangs: () => hangs,
    onHangs(tell) {
      const one = () => tell();
      hearHangs.add(one);
      return () => void hearHangs.delete(one);
    },
    watch(onChange) {
      const one = () => onChange();
      watchers.add(one);
      if (watchers.size === 1) {
        read();
        owed = false;
        through(own, () => {
          if (made) link(made.from);
          if (pace) hears = pace.but.watch(changed);
        });
      }
      return () => {
        watchers.delete(one);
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
 * A value worked out from other stores. It watches what `work` asked for the last time, so what it reads may depend on
 * what it read: first who is signed in, then that person's wallet, then the wallet's positions.
 *
 * Looked at through another wallet (`through`) it is worked out for that one, and kept beside this one. Prices and whatever else is the same whichever
 * wallet is open are there once.
 */
export function derive<T>(work: (get: Get) => T, pace?: Pace): Store<T> {
  const open = cellOf(null, work, pace);
  let others: Map<Lens, Cell<T>> | null = null;
  const cell = (): Cell<T> => {
    if (lens === null) return open;
    // it didn't ask which wallet is open, so it is what it is for everybody. Read first: it may ask by now
    if (open.hangs() === false) {
      open.read();
      if (open.hangs() === false) return open;
    }
    others ??= new Map();
    const known = others.get(lens) ?? cellOf(lens, work, pace);
    others.set(lens, known);
    return known;
  };
  const read = (): T => cell().read();
  // one with a pace of its own can say something else than its sources, so whoever stands on it asks it itself
  if (!pace) restsOn.set(read, (seen) => ((lens && open.hangs() !== false && others?.get(lens)) || open).sources(seen));
  return {
    read,
    watch(onChange) {
      const [as, one] = [lens, cell()];
      const first = one.watch(onChange);
      if (as === null || one !== open) return first;
      let [off, on] = [first, true];
      // from the moment it asks which wallet is open, whoever looks through another one has to hear of that one's
      const unhear = open.onHangs(() =>
        queueMicrotask(() => {
          if (!on || off !== first) return;
          off = through(as, () => cell().watch(onChange));
          first();
          onChange();
        }),
      );
      return () => {
        on = false;
        unhear();
        off();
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
  const lasts = perLens((): { all: readonly { readonly from: [string, unknown][]; readonly is: R }[] } => ({ all: [] }));
  return (from) => {
    const parts = Object.entries(from);
    const mine = lasts();
    const last = mine.all;
    const same = last.find(
      ({ from: was }) =>
        was.length === parts.length && parts.every(([key, one], at) => was[at]?.[0] === key && Object.is(one, was[at]?.[1])),
    );
    // the rows that stayed what they were stay the same objects, so that whoever compares the two lists is done at once
    const now = same ?? { from: parts, is: share(last[0]?.is, work(from)) as R };
    if (now !== last[0]) mine.all = [now, ...last.filter((one) => one !== now)].slice(0, sides);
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
  /** Who watches, through which wallet, and what ends it once the real answer is there. */
  const watchers = new Map<() => void, { readonly as: Lens | null; off: (() => void) | null }>();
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
    if (now)
      for (const tell of all) {
        const one = watchers.get(tell);
        if (one) one.off = through(one.as, () => now.watch(tell));
      }
    for (const tell of all) if (watchers.has(tell)) tell();
  }
  return {
    read: () => real?.read() ?? (missed ? NOT_HERE : COMING),
    watch(onChange) {
      // one of its own for each: the same one may watch twice
      const tell = () => onChange();
      watchers.set(tell, { as: lens, off: real?.watch(tell) ?? null });
      if (!real && !coming) void fetchIt();
      return () => {
        watchers.get(tell)?.off?.();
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
 * any more, so it doesn't stay either. `unconnected`: the wallet isn't connected for trading, so its trading account is nobody's to see here. That is an
 * answer, and asking again brings no other one.
 */
export type Answer<T> =
  { value: T; at: Time; late?: boolean } | { missing: 'loading' } | { missing: 'unread'; why: string; over?: boolean; unconnected?: true };

export const LOADING = { missing: 'loading' } as const;
export const has = <T>(one: Answer<T>): one is { value: T; at: Time; late?: boolean } => 'value' in one;

/**
 * An answer as a screen gets it. Once there was a good one it never goes away because a read is slow or fails: it stays,
 * as `old`, with the time it was true. `whose` says what it is about (a person's wallet, a market): when that changes,
 * the last answer was about something else and is gone. It also goes where the answer itself says that it is `over`.
 */
export function live<T>(whose: (get: Get) => string, work: (get: Get) => Answer<T>, pace?: Pace): Live<T> {
  const lasts = perLens((): { one: { whose: string; value: T; at: Time } | null } => ({ one: null }));
  return derive<Known<T>>((get) => {
    const last = lasts();
    const about = whose(get);
    if (last.one?.whose !== about) last.one = null;
    const now = work(get);
    if (has(now)) {
      last.one = { whose: about, value: now.value, at: now.at };
      return { is: now.late ? 'old' : 'known', value: now.value, at: now.at };
    }
    if (now.missing === 'unread' && now.over) last.one = null;
    if (last.one) return { is: 'old', value: last.one.value, at: last.one.at };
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
