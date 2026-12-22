import { createContext, useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../../shared/api';
import { paceStartsAfresh, pacedPaint, type PacedPaint } from '../../../data/paint-pace';
import { READ_STALE, READS_HELD } from './poll';
import { plain, sameRefusal, share } from '../../../shared/same-answer';
import { isNotOffered } from '../venue-api';
import { liveMarket, type LiveChannel, type LiveMarket, type LiveUpdate } from './live-market';

export type SharedRead<T> = {
  data: T | null;
  failure: Extract<ApiResult<T>, { ok: false }> | null;
  reload: () => void;
  live?: boolean;
};

export interface LiveRead<T> {
  readonly channel: LiveChannel;
  readonly apply: (read: T, update: LiveUpdate) => T | undefined;
}

type Load<T> = (signal: AbortSignal) => Promise<ApiResult<T> | null>;
type Subscriber = { current: { load: Load<unknown>; everyMs: number; retryMs: number; live: LiveRead<unknown> | undefined } };
type Entry = {
  subscribers: Set<Subscriber>;
  listeners: Set<() => void>;
  snapshot: SharedRead<unknown>;
  unpainted: unknown;
  paint: PacedPaint;
  controller: AbortController | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  goodAt: number | null;
  expiry: ReturnType<typeof setTimeout> | undefined;
  asOf: string | null;
  clocks: Set<() => void>;
  live: { readonly read: LiveRead<unknown>; stop: () => void; up: boolean; sinceRead: LiveUpdate | null } | null;
  parked: boolean;
};
type Failure = SharedRead<unknown>['failure'];

const STALE_INTERVALS = 3;
const MIN_STALE_MS = 30_000;
const NOT_OFFERED_RETRY_MS = 60_000;
export { READ_STALE };

const entries = new Map<string, Entry>();
const answers = new WeakMap<object, Entry>();
const NOTHING_YET: SharedRead<never> = { data: null, failure: null, reload: () => undefined, live: false };
let market: LiveMarket = liveMarket;

export function setLiveMarketForTests(next: LiveMarket): LiveMarket {
  const was = market;
  market = next;
  return was;
}

export type VenueReadOverride = (load: Load<unknown>, key: string | null) => SharedRead<unknown>;
export const VenueReadContext = createContext<VenueReadOverride | null>(null);

export function useVenueRead<T>(load: Load<T>, key: string | null, everyMs: number, live?: LiveRead<T>, retryMs = everyMs): SharedRead<T> {
  const override = useContext(VenueReadContext);
  const activeKey = override ? null : key;
  const latest = useRef({ load: load as Load<unknown>, everyMs, retryMs, live: live as LiveRead<unknown> | undefined });
  latest.current = { load: load as Load<unknown>, everyMs, retryMs, live: live as LiveRead<unknown> | undefined };
  const subscribe = useCallback(
    (listener: () => void) => (activeKey === null ? () => undefined : attach(activeKey, latest, listener)),
    [activeKey],
  );
  const snapshot = useCallback(
    () => ((activeKey === null ? undefined : entries.get(activeKey)?.snapshot) ?? NOTHING_YET) as SharedRead<T>,
    [activeKey],
  );
  const liveResult = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (override ? override(load as Load<unknown>, key) : liveResult) as SharedRead<T>;
}

function attach(key: string, subscriber: Subscriber, listener: () => void): () => void {
  let entry = entries.get(key);
  if (!entry) {
    const created: Entry = {
      subscribers: new Set(),
      listeners: new Set(),
      snapshot: NOTHING_YET,
      unpainted: null,
      paint: pacedPaint(() => publish(created, newestOf(created), null)),
      controller: null,
      timer: undefined,
      goodAt: null,
      expiry: undefined,
      asOf: null,
      clocks: new Set(),
      live: null,
      parked: false,
    };
    created.snapshot = { data: null, failure: null, reload: () => restart(created), live: false };
    entries.set(key, created);
    entry = created;
  }
  const own = entry;
  own.subscribers.add(subscriber);
  own.listeners.add(listener);
  if (own.controller === null) start(own);
  const live = subscriber.current.live;
  if (own.live === null && live) watch(own, live);
  watchVisibility();
  return () => {
    own.subscribers.delete(subscriber);
    own.listeners.delete(listener);
    if (own.subscribers.size > 0) return;
    stop(own);
    clearTimeout(own.expiry);
    own.live?.stop();
    own.live = null;
    own.paint.drop();
    if (entries.get(key) === own) entries.delete(key);
    if (entries.size === 0) paceStartsAfresh();
  };
}

function start(entry: Entry) {
  const controller = new AbortController();
  entry.controller = controller;
  const loop = async () => {
    expireIfOld(entry);
    await read(entry, controller.signal);
    if (controller.signal.aborted) return;
    if (entry.live?.up) {
      entry.parked = true;
      return;
    }
    const { failure } = entry.snapshot;
    const waitMs = every(entry, failure === null ? 'everyMs' : 'retryMs');
    entry.timer = setTimeout(() => void loop(), isNotOffered(failure) ? Math.max(waitMs, NOT_OFFERED_RETRY_MS) : waitMs);
  };
  void loop();
}

function stop(entry: Entry) {
  entry.parked = false;
  entry.controller?.abort();
  entry.controller = null;
  clearTimeout(entry.timer);
  entry.timer = undefined;
}

function restart(entry: Entry) {
  if (entry.controller === null) return;
  stop(entry);
  start(entry);
}

export function reloadAllVenueReads() {
  for (const entry of entries.values()) restart(entry);
}

export function reloadVenueReads(...keys: string[]) {
  for (const key of keys) {
    const entry = entries.get(key);
    if (entry) restart(entry);
  }
}

function every(entry: Entry, wait: 'everyMs' | 'retryMs' = 'everyMs'): number {
  let shortest = Infinity;
  for (const subscriber of entry.subscribers) shortest = Math.min(shortest, subscriber.current[wait]);
  return Number.isFinite(shortest) ? shortest : 0;
}

async function read(entry: Entry, signal: AbortSignal) {
  let newest: Subscriber | undefined;
  for (const subscriber of entry.subscribers) newest = subscriber;
  if (!newest) return;
  if (entry.live && entry.snapshot.data !== null) entry.live.sinceRead = null;
  try {
    const result = await newest.current.load(signal);
    if (signal.aborted) return;
    if (result === null) {
      entry.goodAt = null;
      publish(entry, null, null);
    } else if (result.ok) {
      entry.goodAt = Date.now();
      arm(entry);
      publish(entry, result.data, null);
      const overtook = entry.live?.sinceRead;
      if (entry.live && overtook) {
        entry.live.sinceRead = null;
        takeLive(entry, entry.live, overtook, true);
      }
    } else if (result.code === READS_HELD) {
      return;
    } else publish(entry, fresh(entry) ? newestOf(entry) : null, result);
  } catch {
    return;
  }
}

function watch(entry: Entry, read: LiveRead<unknown>) {
  const live: NonNullable<Entry['live']> = { read, up: false, sinceRead: null, stop: () => undefined };
  entry.live = live;
  live.stop = market.watch(read.channel, {
    update: (update) => {
      if (entry.live !== live) return;
      live.sinceRead = update;
      takeLive(entry, live, update);
    },
    down: () => {
      if (entry.live !== live) return;
      live.sinceRead = null;
      if (!live.up) return;
      live.up = false;
      entry.goodAt = Date.now();
      arm(entry);
      publish(entry, newestOf(entry), entry.snapshot.failure);
      if (entry.parked) restart(entry);
    },
  });
}

function takeLive(entry: Entry, live: NonNullable<Entry['live']>, update: LiveUpdate, justRead = false) {
  const newest = newestOf(entry);
  if (newest === null) return;
  const next = live.read.apply(newest, update);
  if (next === undefined) return;
  live.up = true;
  if (entry.timer !== undefined) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.parked = true;
  }
  entry.goodAt = Date.now();
  arm(entry);
  if (justRead) return publish(entry, next, null);
  entry.unpainted = next;
  entry.paint.ask();
}

const newestOf = (entry: Entry) => entry.unpainted ?? entry.snapshot.data;

const staleAfter = (entry: Entry) => Math.max(MIN_STALE_MS, STALE_INTERVALS * every(entry));
const fresh = (entry: Entry) => entry.goodAt !== null && Date.now() - entry.goodAt <= staleAfter(entry);

function expireIfOld(entry: Entry) {
  if (entry.snapshot.data === null || entry.live?.up || fresh(entry)) return;
  publish(entry, null, entry.snapshot.failure ?? { ok: false, reason: 'unreachable', code: READ_STALE, message: '' });
}

function arm(entry: Entry) {
  clearTimeout(entry.expiry);
  entry.expiry = setTimeout(
    () => {
      entry.expiry = undefined;
      expireIfOld(entry);
      if (entry.snapshot.data !== null) arm(entry);
    },
    staleAfter(entry) + 1,
  );
}

let watching = false;
function watchVisibility() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return;
    for (const entry of entries.values()) {
      if (entry.goodAt === null || fresh(entry)) continue;
      expireIfOld(entry);
      restart(entry);
    }
  });
}

function publish(entry: Entry, data: unknown, failure: Failure) {
  entry.unpainted = null;
  entry.paint.drop();
  const before = entry.snapshot;
  const next = share(before.data, data, { stampAt: 'asOf' });
  const nextFailure = sameRefusal(before.failure, failure) ? before.failure : failure;
  const live = entry.live?.up === true;
  const stamp = data === before.data ? entry.asOf : stampOf(data);
  if (next === before.data && nextFailure === before.failure && live === (before.live === true)) {
    if (stamp !== null && stamp !== entry.asOf) {
      entry.asOf = stamp;
      for (const clock of entry.clocks) clock();
    }
    return;
  }
  entry.asOf = stamp;
  if (typeof next === 'object' && next !== null) answers.set(next, entry);
  entry.snapshot = { data: next, failure: nextFailure, reload: before.reload, live };
  for (const listener of entry.listeners) listener();
  for (const clock of entry.clocks) clock();
}

const stampOf = (data: unknown) => (plain(data) && typeof data.asOf === 'string' ? data.asOf : null);
export function useFreshAsOf(answer: { asOf: string } | null | undefined): string | null {
  return useClock(answer, (iso) => iso);
}

export function useFreshStep(answer: { asOf: string } | null | undefined, stepMs: number): number | null {
  return useClock(answer, (iso) => Math.floor(Date.parse(iso) / stepMs) * stepMs);
}

function useClock<V>(answer: { asOf: string } | null | undefined, pick: (iso: string) => V): V | null {
  const entry = answer ? answers.get(answer) : undefined;
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!entry) return () => undefined;
      entry.clocks.add(changed);
      return () => void entry.clocks.delete(changed);
    },
    [entry],
  );
  const now = () => (answer ? pick(entry && entry.snapshot.data === answer && entry.asOf ? entry.asOf : answer.asOf) : null);
  return useSyncExternalStore(subscribe, now, now);
}
