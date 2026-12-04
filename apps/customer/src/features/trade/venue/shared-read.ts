import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../../shared/api';
import { plain, sameRefusal, share } from '../../../shared/same-answer';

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
 * An answer that reads the same as the one on screen is not published again: the venue stamps every answer with a
 * new `asOf`, and publishing each one redrew every panel on the desk about twice a second with nothing changed. Only the
 * root `asOf` is set aside when comparing, and every part that reads the same keeps its identity, so a panel whose own
 * part did not change can skip its redraw. The newest `asOf` still reaches the "as of" lines and the chart's clock, through
 * `useFreshAsOf` and `useFreshStep`; a refusal read again is the same refusal unless what it says changed.
 */
export type SharedRead<T> = {
  data: T | null;
  failure: Extract<ApiResult<T>, { ok: false }> | null;
  reload: () => void;
};

type Load<T> = (signal: AbortSignal) => Promise<ApiResult<T> | null>;
type Subscriber = { current: { load: Load<unknown>; everyMs: number } };
type Entry = {
  subscribers: Set<Subscriber>;
  listeners: Set<() => void>;
  snapshot: SharedRead<unknown>;
  controller: AbortController | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The newest `asOf` of an answer that read the same as the one on screen, and the "as of" lines that show it. */
  asOf: string | null;
  clocks: Set<() => void>;
};
type Failure = SharedRead<unknown>['failure'];

const entries = new Map<string, Entry>();
/** Which read each published answer came from, so its "as of" line can follow the newest stamp. */
const answers = new WeakMap<object, Entry>();
const NOTHING_YET: SharedRead<never> = { data: null, failure: null, reload: () => undefined };

/** Reads `load` under `key` once per `everyMs` for every panel that passes the same key. */
export function useVenueRead<T>(load: Load<T>, key: string, everyMs: number): SharedRead<T> {
  const latest = useRef({ load: load as Load<unknown>, everyMs });
  latest.current = { load: load as Load<unknown>, everyMs };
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
      asOf: null,
      clocks: new Set(),
    };
    created.snapshot = { data: null, failure: null, reload: () => restart(created) };
    entries.set(key, created);
    entry = created;
  }
  const own = entry;
  own.subscribers.add(subscriber);
  own.listeners.add(listener);
  if (own.controller === null) start(own);
  return () => {
    own.subscribers.delete(subscriber);
    own.listeners.delete(listener);
    if (own.subscribers.size > 0) return;
    stop(own);
    if (entries.get(key) === own) entries.delete(key);
  };
}

function start(entry: Entry) {
  const controller = new AbortController();
  entry.controller = controller;
  const loop = async () => {
    await read(entry, controller.signal);
    if (controller.signal.aborted) return;
    entry.timer = setTimeout(() => void loop(), every(entry));
  };
  void loop();
}

function stop(entry: Entry) {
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

/** Reads each of `keys` again now, for every panel showing it, as each one's `reload` does; a key nobody shows is skipped. */
export function reloadVenueReads(...keys: string[]) {
  for (const key of keys) {
    const entry = entries.get(key);
    if (entry) restart(entry);
  }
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
    else if (result.ok) publish(entry, result.data, null);
    else publish(entry, entry.snapshot.data, result);
  } catch {
    return;
  }
}

function publish(entry: Entry, data: unknown, failure: Failure) {
  const before = entry.snapshot;
  const next = share(before.data, data, { stampAt: 'asOf' });
  const nextFailure = sameRefusal(before.failure, failure) ? before.failure : failure;
  if (next === before.data && nextFailure === before.failure) {
    const stamp = failure === null ? stampOf(data) : null;
    if (stamp !== null && stamp !== entry.asOf) {
      entry.asOf = stamp;
      for (const clock of entry.clocks) clock();
    }
    return;
  }
  entry.asOf = stampOf(next);
  if (typeof next === 'object' && next !== null) answers.set(next, entry);
  entry.snapshot = { data: next, failure: nextFailure, reload: before.reload };
  for (const listener of entry.listeners) listener();
  for (const clock of entry.clocks) clock();
}

const stampOf = (data: unknown) => (plain(data) && typeof data.asOf === 'string' ? data.asOf : null);
/**
 * The newest time the venue stamped `answer`. A read that answers the same isn't published again, so `answer.asOf` is
 * when it last changed; this is when it was last read. An answer that is not a shared read's shows its own `asOf`.
 */
export function useFreshAsOf(answer: { asOf: string } | null | undefined): string | null {
  return useClock(answer, (iso) => iso);
}

/** The same, floored to `stepMs` (epoch ms): a chart redraws once per candle, not once per read. */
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
