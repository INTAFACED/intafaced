import { pageAway } from './page-away';
import type { Loadable, Refused } from './types';
import type { Source } from './source';
import { readArrived, watchLink, type LinkEvent } from './feed-link';
import type { UiMessage } from '../shared/ui-copy';
import { standsAside } from '../shared/silent-line';
import { mayWait } from '../shared/together';

export type Outcome<T> = { ok: true; data: T } | { ok: false; reason: string; code?: string; status?: number; messageCopy?: UiMessage };
export type Fetcher<T> = (signal: AbortSignal) => Promise<Outcome<T>>;

export interface VisibilitySource {
  isVisible(): boolean;
  subscribe(listener: () => void): () => void;
}

export interface PollStats {
  requestsLastMinute: number;
  peakPerMinute: number;
  totalRequests: number;
  deferred: number;
  limit: number;
  activeKeys: number;
}

export interface PollerOptions {
  budgetPerMinute?: number;
  now?: () => number;
  elapsed?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  visibility?: VisibilitySource;
  link?: (listener: (event: LinkEvent) => void) => () => void;
  staleIntervals?: number;
  minStaleMs?: number;
}

export interface SourceOptions {
  intervalMs: number;
}

export interface Poller {
  source<T>(key: string, fetcher: Fetcher<T>, options: SourceOptions): Source<T>;
  refresh(key: string): void;
  recordExternalRequest(count?: number): void;
  stats(): PollStats;
  dispose(): void;
}

const WINDOW_MS = 60_000;
const IDLE_EVICT_MS = 5 * 60_000;
const MAX_BACKOFF = 8;
const BURST = 20;
const EARLY_RETRY_MS = 2_000;
const EARLY_RETRIES = 3;
/** A read that came back by itself waits this long for others to go with. */
const COMPANY_MS = 2_000;
const WAKE_COALESCE_MS = 250;
/** Asked longer ago than this and still without an answer, when others answer again: it may have been asked before the service came back. */
const JUST_ASKED_MS = 1_000;

class RequestBudget {
  private stamps: number[] = [];
  peak = 0;
  total = 0;
  deferred = 0;
  constructor(readonly limit: number) {}

  private prune(now: number) {
    const cutoff = now - WINDOW_MS;
    let i = 0;
    while (i < this.stamps.length && (this.stamps[i] ?? 0) <= cutoff) i += 1;
    if (i > 0) this.stamps.splice(0, i);
  }

  count(now: number): number {
    this.prune(now);
    return this.stamps.length;
  }

  tryAcquire(now: number): number {
    this.prune(now);
    if (this.stamps.length >= this.limit) {
      this.deferred += 1;
      return Math.max(1, (this.stamps[0] ?? now) + WINDOW_MS - now + 1);
    }
    this.record(now, 1);
    return 0;
  }

  record(now: number, count: number) {
    this.prune(now);
    for (let i = 0; i < count; i += 1) this.stamps.push(now);
    this.total += count;
    this.peak = Math.max(this.peak, this.stamps.length);
  }
}

interface Failure extends Refused {
  kind: 'refused' | 'error';
  slowDown?: true;
}

interface Entry {
  key: string;
  fetcher: Fetcher<unknown>;
  intervals: Map<number, number>;
  listeners: Set<() => void>;
  snapshot: Loadable<unknown>;
  lastGood: { data: unknown; at: number; seenAt: number } | null;
  failure: Failure | null;
  fails: number;
  startedAt: number;
  startedWall: number;
  inflight: AbortController | null;
  /** Asked before that one, and still without an answer. */
  older: AbortController | null;
  /** How long its last answer took. A slow service isn't asked twice for being slow. */
  tookMs: number;
  timer: unknown;
  /** Its time came: nobody pressed or opened anything that waits for it. */
  byItself: boolean;
  ageing: unknown;
  idleSince: number | null;
  retry: () => void;
}

export function classifyFailure(outcome: { reason: string; code?: string; status?: number; messageCopy?: UiMessage }): Failure {
  const status = outcome.status;
  if (status === 401) return { kind: 'refused', code: outcome.code ?? 'auth.required' };
  if (status === 429) return { kind: 'error', code: outcome.code ?? 'edge.rate_limited', slowDown: true };
  const gap = outcome.messageCopy?.gap;
  if (status !== undefined && status >= 400 && status < 500)
    return { kind: 'refused', code: outcome.code ?? 'unknown', ...(gap ? { gap } : {}) };
  return { kind: 'error', code: outcome.code ?? outcome.reason };
}

function hashUnit(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export function documentVisibility(): VisibilitySource {
  return {
    isVisible: () => !pageAway(),
    subscribe(listener) {
      if (typeof document === 'undefined') return () => undefined;
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
  };
}

export function createPoller(options: PollerOptions = {}): Poller {
  const wall = options.now ?? (() => Date.now());
  const now = options.elapsed ?? options.now ?? (() => performance.now());
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const visibility = options.visibility ?? documentVisibility();
  const staleIntervals = options.staleIntervals ?? 3;
  const minStaleMs = options.minStaleMs ?? 30_000;
  const budget = new RequestBudget(options.budgetPerMinute ?? 120);
  const entries = new Map<string, Entry>();
  const handles = new Map<string, Source<unknown>>();
  let subscriberSeq = 0;

  const interval = (entry: Entry): number => {
    let best = Infinity;
    for (const ms of entry.intervals.values()) if (ms < best) best = ms;
    return best;
  };

  const staleAfter = (entry: Entry): number =>
    Math.max(minStaleMs, staleIntervals * (Number.isFinite(interval(entry)) ? interval(entry) : minStaleMs));

  function ageOut(entry: Entry) {
    if (entry.ageing !== null) clearTimer(entry.ageing);
    entry.ageing = null;
    if (!entry.failure || !entry.lastGood || entry.snapshot.status !== 'ready') return;
    entry.ageing = setTimer(
      () => {
        entry.ageing = null;
        recompute(entry);
      },
      Math.max(0, entry.lastGood.seenAt + staleAfter(entry) - now()) + 1,
    );
  }

  function recompute(entry: Entry) {
    const t = now();
    const next: Loadable<unknown> = (() => {
      if (entry.failure?.kind === 'refused') {
        const { code, gap } = entry.failure;
        return { status: 'refused', code, ...(gap ? { gap } : {}) } as const;
      }
      if (entry.lastGood) {
        if (!entry.failure || t - entry.lastGood.seenAt <= staleAfter(entry))
          return { status: 'ready', data: entry.lastGood.data, asOf: entry.lastGood.at } as const;
      }
      if (entry.failure) return { status: 'error', retry: entry.retry } as const;
      return { status: 'loading' } as const;
    })();
    const prev = entry.snapshot;
    const same =
      prev.status === next.status &&
      (next.status === 'ready'
        ? prev.status === 'ready' && prev.data === next.data && prev.asOf === next.asOf
        : next.status === 'refused'
          ? prev.status === 'refused' && prev.code === next.code
          : next.status === 'error'
            ? prev.status === 'error' && prev.retry === next.retry
            : true);
    if (same) return;
    entry.snapshot = next;
    for (const listener of Array.from(entry.listeners)) listener();
  }

  const dueNowUnlessSlowedDown = (entry: Entry): boolean =>
    !entry.failure?.slowDown &&
    (!entry.lastGood || now() - entry.startedAt >= interval(entry) || wall() - entry.startedWall >= interval(entry));

  function stop(entry: Entry) {
    if (entry.timer !== null) {
      clearTimer(entry.timer);
      entry.timer = null;
    }
  }

  function plan(entry: Entry) {
    stop(entry);
    if (entry.intervals.size === 0 || entry.inflight || !visibility.isVisible()) return;
    const base = interval(entry);
    const multiplier = Math.min(2 ** entry.fails, MAX_BACKOFF);
    const backedOff = base * multiplier + (entry.fails === 0 ? hashUnit(entry.key) * 0.2 * base : 0);
    const early = entry.snapshot.status === 'error' && !entry.failure?.slowDown && entry.fails <= EARLY_RETRIES;
    const wait = early ? Math.min(backedOff, EARLY_RETRY_MS * 2 ** (entry.fails - 1)) : backedOff;
    const delay = Math.max(0, entry.startedAt + wait - now());
    entry.timer = setTimer(() => {
      entry.timer = null;
      entry.byItself = entry.lastGood !== null;
      run(entry);
    }, delay);
  }

  const waiting: Entry[] = [];
  let drainTimer: unknown = null;

  const runnable = (entry: Entry) => entry.intervals.size > 0 && !entry.inflight && visibility.isVisible();

  function scheduleDrain(ms: number) {
    if (drainTimer !== null) return;
    drainTimer = setTimer(() => {
      drainTimer = null;
      drain();
    }, ms);
  }

  const burst = Math.max(1, Math.min(BURST, Math.floor(budget.limit / 4)));
  const perMs = (budget.limit - burst) / WINDOW_MS;
  let tokens = burst;
  let refilledAt = now();

  function acquire(): number {
    const t = now();
    tokens = Math.min(burst, tokens + (t - refilledAt) * perMs);
    refilledAt = t;
    if (tokens < 1) {
      budget.deferred += 1;
      return Math.max(1, Math.ceil((1 - tokens) / perMs));
    }
    const wait = budget.tryAcquire(t);
    if (wait === 0) tokens -= 1;
    return wait;
  }

  function drain() {
    while (waiting.length > 0) {
      const head = waiting[0] as Entry;
      if (!runnable(head)) {
        waiting.shift();
        continue;
      }
      const wait = acquire();
      if (wait > 0) {
        scheduleDrain(wait);
        return;
      }
      waiting.shift();
      start(head);
    }
  }

  function run(entry: Entry, first = false) {
    stop(entry);
    if (!runnable(entry)) return;
    const queued = waiting.indexOf(entry);
    if (queued >= 0) {
      if (first && queued > 0) waiting.unshift(...waiting.splice(queued, 1));
      return;
    }
    if (waiting.length === 0) {
      const wait = acquire();
      if (wait === 0) {
        start(entry);
        return;
      }
      scheduleDrain(wait);
    }
    if (first) waiting.unshift(entry);
    else waiting.push(entry);
  }

  function endCalls(entry: Entry, answered?: AbortController) {
    for (const one of [entry.inflight, entry.older]) if (one !== answered) one?.abort();
    entry.inflight = null;
    entry.older = null;
  }

  function start(entry: Entry) {
    const controller = new AbortController();
    standsAside(controller.signal);
    if (entry.byItself) mayWait(controller.signal, COMPANY_MS);
    entry.byItself = false;
    entry.inflight = controller;
    const asked = now();
    entry.startedAt = asked;
    entry.startedWall = wall();
    const finish = (outcome: Outcome<unknown> | null) => {
      const isOlder = entry.older === controller;
      if (entry.inflight !== controller && !isOlder) return;
      if (!outcome?.ok && entry.older) {
        if (!isOlder) entry.inflight = entry.older;
        entry.older = null;
        if (entry.inflight) return;
      }
      endCalls(entry, controller);
      if (outcome?.ok) entry.tookMs = now() - asked;
      if (outcome?.ok) {
        entry.lastGood = { data: outcome.data, at: wall(), seenAt: now() };
        readArrived();
        entry.failure = null;
        entry.fails = 0;
      } else {
        entry.failure = outcome ? classifyFailure(outcome) : { kind: 'error', code: 'unreachable' };
        entry.fails += 1;
      }
      recompute(entry);
      ageOut(entry);
      plan(entry);
    };
    entry.fetcher(controller.signal).then(finish, () => finish(null));
  }

  function onVisibilityChange() {
    for (const entry of entries.values()) {
      if (!visibility.isVisible()) {
        stop(entry);
        continue;
      }
      if (entry.lastGood && wall() - entry.lastGood.at > staleAfter(entry)) {
        entry.lastGood = null;
        recompute(entry);
      }
      if (entry.intervals.size === 0 || entry.inflight) continue;
      if (dueNowUnlessSlowedDown(entry)) run(entry);
      else plan(entry);
    }
  }
  const unsubscribeVisibility = visibility.subscribe(onVisibilityChange);

  function onLink(event: LinkEvent) {
    if (event === 'offline') return;
    for (const entry of entries.values()) {
      if (entry.intervals.size === 0 || entry.failure?.slowDown) continue;
      if (event === 'woke') {
        const wallNow = wall();
        if (entry.lastGood && wallNow - entry.lastGood.at > staleAfter(entry)) {
          entry.lastGood = null;
          recompute(entry);
        }
        // Visibility change just started a fresh fetch moments ago (measured by wall clock, not monotonic clock which pauses during sleep): don't abort and restart it.
        if (entry.inflight && wallNow >= entry.startedWall && wallNow - entry.startedWall < WAKE_COALESCE_MS) continue;
        endCalls(entry);
      } else if (
        event === 'answered' &&
        entry.inflight &&
        !entry.older &&
        now() - entry.startedAt >= Math.max(JUST_ASKED_MS, 3 * entry.tookMs)
      ) {
        // the one that hangs may only be slow: whichever of the two answers first counts
        entry.older = entry.inflight;
        entry.inflight = null;
      } else if (!entry.failure) continue;
      entry.fails = 0;
      run(entry);
    }
  }
  const unlink = options.link?.(onLink) ?? (() => undefined);

  function sweep() {
    const t = now();
    for (const [key, entry] of entries) {
      if (entry.intervals.size === 0 && entry.idleSince !== null && t - entry.idleSince > IDLE_EVICT_MS) {
        stop(entry);
        entries.delete(key);
        for (const handleKey of handles.keys()) if (handleKey.startsWith(`${key}|`)) handles.delete(handleKey);
      }
    }
  }

  function entryFor(key: string, fetcher: Fetcher<unknown>): Entry {
    let entry = entries.get(key);
    if (!entry) {
      const created: Entry = {
        key,
        fetcher,
        intervals: new Map(),
        listeners: new Set(),
        snapshot: { status: 'loading' },
        lastGood: null,
        failure: null,
        fails: 0,
        startedAt: -Infinity,
        startedWall: -Infinity,
        inflight: null,
        older: null,
        tookMs: 0,
        timer: null,
        byItself: false,
        ageing: null,
        idleSince: null,
        retry: () => {
          created.fails = 0;
          if (!created.lastGood) {
            created.failure = null;
            recompute(created);
          }
          run(created);
        },
      };
      entries.set(key, created);
      entry = created;
    }
    entry.fetcher = fetcher;
    return entry;
  }

  return {
    source<T>(key: string, fetcher: Fetcher<T>, sourceOptions: SourceOptions): Source<T> {
      sweep();
      const entry = entryFor(key, fetcher as Fetcher<unknown>);
      const handleKey = `${key}|${sourceOptions.intervalMs}`;
      const cached = handles.get(handleKey);
      if (cached) return cached as Source<T>;
      const handle: Source<T> = {
        subscribe(listener) {
          const id = (subscriberSeq += 1);
          const first = entry.intervals.size === 0;
          entry.intervals.set(id, sourceOptions.intervalMs);
          entry.listeners.add(listener);
          entry.idleSince = null;
          if (first) {
            if (dueNowUnlessSlowedDown(entry)) run(entry);
            else plan(entry);
          } else if (!entry.inflight) {
            plan(entry);
          }
          return () => {
            entry.intervals.delete(id);
            entry.listeners.delete(listener);
            if (entry.intervals.size === 0) {
              stop(entry);
              entry.idleSince = now();
            } else if (!entry.inflight) plan(entry);
          };
        },
        getSnapshot: () => entry.snapshot as Loadable<T>,
      };
      handles.set(handleKey, handle as Source<unknown>);
      return handle;
    },
    refresh(key) {
      const entry = entries.get(key);
      if (!entry) return;
      endCalls(entry);
      run(entry, true);
    },
    recordExternalRequest(count = 1) {
      budget.record(now(), count);
    },
    stats() {
      return {
        requestsLastMinute: budget.count(now()),
        peakPerMinute: budget.peak,
        totalRequests: budget.total,
        deferred: budget.deferred,
        limit: budget.limit,
        activeKeys: [...entries.values()].filter((e) => e.intervals.size > 0).length,
      };
    },
    dispose() {
      unsubscribeVisibility();
      unlink();
      if (drainTimer !== null) clearTimer(drainTimer);
      drainTimer = null;
      waiting.length = 0;
      for (const entry of entries.values()) {
        stop(entry);
        if (entry.ageing !== null) clearTimer(entry.ageing);
        endCalls(entry);
        entry.intervals.clear();
        entry.listeners.clear();
      }
      entries.clear();
      handles.clear();
    },
  };
}

let shared: Poller | null = null;

export function defaultPoller(): Poller {
  shared ??= createPoller({ link: watchLink });
  return shared;
}
