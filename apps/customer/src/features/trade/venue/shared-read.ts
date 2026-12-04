import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../../shared/api';
import { liveMarket, type LiveChannel, type LiveMarket, type LiveUpdate } from './live-market';

/**
 * One read of the venue per key, however many panels show it. Every panel on the desk that shows a market's best prices,
 * book, leverage or an account's balances subscribes here by the read's key; the first subscriber starts one loop that
 * reads it now and then every `everyMs` (the shortest any subscriber asks for), each read waiting for the last to end,
 * and the last one to leave stops the loop, aborts the read in flight and forgets the answer. So two panels on one
 * market make one request per interval, and mounting another panel on a market already shown adds no request and shows
 * the answer at once.
 *
 * The reply keeps `usePolled`'s contract: the last good answer stays on screen between reads, `failure` is the last
 * read's refusal (cleared by a good one), a load that answers null clears the data, and `reload` reads again now (for
 * every panel on that key). A key names one read: two call sites that pass the same key must load the same thing. A
 * load only reads: only one subscriber's load runs, so a load that sets its caller's state or calls back its caller acts for
 * one panel alone, and such a read keeps `usePolled`.
 *
 * A read with a `live` channel (the venue's book, best prices or candles: `live-reads.ts`) takes the stream's updates into
 * the last answer as they come, and its loop stops reading while the stream is live; the moment the stream is down it
 * reads at once and every `everyMs` again. `live` says which: true while the stream feeds the answer. A live read whose
 * reads then fail drops its answer once it is `STALE_AFTER_MS` old: an old price is missing, not live.
 */
export type SharedRead<T> = {
  data: T | null;
  failure: Extract<ApiResult<T>, { ok: false }> | null;
  reload: () => void;
  /** True while the stream feeds the answer; absent or false: it is read. */
  live?: boolean;
};

/** How the stream's update goes into the read: undefined leaves it as it is. One key always names one channel. */
export interface LiveRead<T> {
  readonly channel: LiveChannel;
  readonly apply: (read: T, update: LiveUpdate) => T | undefined;
}

/** A live read's answer older than this is dropped when its reads fail. */
export const STALE_AFTER_MS = 30_000;

type Load<T> = (signal: AbortSignal) => Promise<ApiResult<T> | null>;
type Subscriber = { current: { load: Load<unknown>; everyMs: number; live: LiveRead<unknown> | undefined } };
type Entry = {
  subscribers: Set<Subscriber>;
  listeners: Set<() => void>;
  snapshot: SharedRead<unknown>;
  controller: AbortController | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The stream feeding this read, while one is watched. */
  live: { readonly read: LiveRead<unknown>; stop: () => void; up: boolean; early: LiveUpdate | null } | null;
  /** The loop stopped reading because the stream is live. */
  parked: boolean;
  /** When the answer on screen was last good (read or streamed). */
  goodAt: number;
};

const entries = new Map<string, Entry>();
const NOTHING_YET: SharedRead<never> = { data: null, failure: null, reload: () => undefined, live: false };
let market: LiveMarket = liveMarket;

/** A test's own live market; returns the one it replaced. */
export function setLiveMarketForTests(next: LiveMarket): LiveMarket {
  const was = market;
  market = next;
  return was;
}

/** Reads `load` under `key` once per `everyMs` for every panel that passes the same key, and from `live` while it streams. */
export function useVenueRead<T>(load: Load<T>, key: string, everyMs: number, live?: LiveRead<T>): SharedRead<T> {
  const latest = useRef({ load: load as Load<unknown>, everyMs, live: live as LiveRead<unknown> | undefined });
  latest.current = { load: load as Load<unknown>, everyMs, live: live as LiveRead<unknown> | undefined };
  const subscribe = useCallback((listener: () => void) => attach(key, latest, listener), [key]);
  const snapshot = useCallback(() => (entries.get(key)?.snapshot ?? NOTHING_YET) as SharedRead<T>, [key]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function attach(key: string, subscriber: Subscriber, listener: () => void): () => void {
  let entry = entries.get(key);
  if (!entry) {
    const created: Entry = {
      subscribers: new Set(),
      listeners: new Set(),
      snapshot: NOTHING_YET,
      controller: null,
      timer: undefined,
      live: null,
      parked: false,
      goodAt: 0,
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
  return () => {
    own.subscribers.delete(subscriber);
    own.listeners.delete(listener);
    if (own.subscribers.size > 0) return;
    stop(own);
    own.live?.stop();
    own.live = null;
    if (entries.get(key) === own) entries.delete(key);
  };
}

/** Puts one stream update into the answer on screen. */
function takeLive(entry: Entry, live: NonNullable<Entry['live']>, update: LiveUpdate) {
  if (entry.snapshot.data === null) return;
  const next = live.read.apply(entry.snapshot.data, update);
  if (next === undefined) return;
  live.up = true;
  entry.goodAt = Date.now();
  publish(entry, next, null);
}

/** Takes the stream's updates into the read; a stream that goes down sends the loop back to reading at once. */
function watch(entry: Entry, read: LiveRead<unknown>) {
  const live: NonNullable<Entry['live']> = { read, up: false, early: null, stop: () => undefined };
  entry.live = live;
  live.stop = market.watch(read.channel, {
    update: (update) => {
      if (entry.live !== live) return;
      if (entry.snapshot.data === null) live.early = update;
      else takeLive(entry, live, update);
    },
    down: () => {
      if (entry.live !== live) return;
      live.early = null;
      if (!live.up) return;
      live.up = false;
      publish(entry, entry.snapshot.data, entry.snapshot.failure);
      if (entry.parked) restart(entry);
    },
  });
}

function start(entry: Entry) {
  const controller = new AbortController();
  entry.controller = controller;
  const loop = async () => {
    await read(entry, controller.signal);
    if (controller.signal.aborted) return;
    if (entry.live?.up) {
      entry.parked = true;
      return;
    }
    entry.timer = setTimeout(() => void loop(), every(entry));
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

/** The shortest interval any subscriber asked for. */
function every(entry: Entry): number {
  let shortest = Infinity;
  for (const subscriber of entry.subscribers) shortest = Math.min(shortest, subscriber.current.everyMs);
  return Number.isFinite(shortest) ? shortest : 0;
}

/** Reads once for every subscriber of the entry; a read that threw is tried again on the next tick. */
async function read(entry: Entry, signal: AbortSignal) {
  let newest: Subscriber | undefined;
  for (const subscriber of entry.subscribers) newest = subscriber;
  if (!newest) return;
  try {
    const result = await newest.current.load(signal);
    if (signal.aborted) return;
    if (result === null) publish(entry, null, null);
    else if (result.ok) {
      entry.goodAt = Date.now();
      publish(entry, result.data, null);
      const early = entry.live?.early;
      if (entry.live && early) {
        entry.live.early = null;
        takeLive(entry, entry.live, early);
      }
    } else if (entry.live && !entry.live.up && Date.now() - entry.goodAt > STALE_AFTER_MS) publish(entry, null, result);
    else publish(entry, entry.snapshot.data, result);
  } catch {
    return;
  }
}

function publish(entry: Entry, data: unknown, failure: SharedRead<unknown>['failure']) {
  const live = entry.live?.up === true;
  if (entry.snapshot.data === data && entry.snapshot.failure === failure && entry.snapshot.live === live) return;
  entry.snapshot = { data, failure, reload: entry.snapshot.reload, live };
  for (const listener of entry.listeners) listener();
}
