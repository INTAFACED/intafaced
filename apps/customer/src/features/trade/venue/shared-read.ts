import { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../../shared/api';
import { answeredAgain, watchLink } from '../../../data/feed-link';
import { paceStartsAfresh, pacedPaint, type PacedPaint } from '../../../data/paint-pace';
import { useWhenSet } from '../../../shared/outside';
import { clearsWithAccount } from '../../../shared/account-stands';
import { accountMoved, isAccountStreamLive, watchAccountMoves, watchAccountStreamLive, type AccountPart } from './account-moves';
import { READ_STALE, READS_HELD, VENUE_IDLE_POLL_MS, VENUE_POLL_MS } from './poll';
import { plain, sameRefusal, share } from '../../../shared/same-answer';
import { mayWait, untilBeat } from '../../../shared/together';
import { isNotOffered } from '../venue-api';
import { liveMarket, type LiveChannel, type LiveMarket, type LiveUpdate } from './live-market';

export type SharedRead<T> = {
  data: T | null;
  failure: Extract<ApiResult<T>, { ok: false }> | null;
  reload: () => void;
  live?: boolean;
  lastSaid?: T | null;
  /** Only about somebody's account: `data` may have changed since (`speaksForNow`), and it is being asked for again. */
  unsure?: boolean;
};

export interface LiveRead<T> {
  readonly channel: LiveChannel;
  readonly apply: (read: T, update: LiveUpdate) => T | undefined;
  readonly skips?: (read: T, update: LiveUpdate) => boolean;
}

export type Load<T> = (signal: AbortSignal) => Promise<ApiResult<T> | null>;
export type Subscriber = {
  current: { load: Load<unknown>; everyMs: number; retryMs: number; live: LiveRead<unknown> | undefined; keepsLastAnswer: boolean };
};
type Entry = {
  readonly key: string;
  subscribers: Set<Subscriber>;
  listeners: Set<() => void>;
  snapshot: SharedRead<unknown>;
  unpainted: unknown;
  paint: PacedPaint;
  controller: AbortController | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  goodAt: number | null;
  expiry: ReturnType<typeof setTimeout> | undefined;
  doubts: ReturnType<typeof setTimeout> | undefined;
  unsure: boolean;
  asOf: string | null;
  asOfSeenAt: number;
  clocks: Set<() => void>;
  live: { readonly read: LiveRead<unknown>; stop: () => void; up: boolean; heardAt: number; sinceRead: LiveUpdate | null } | null;
  parked: boolean;
  pausedHidden: boolean;
  reconcileSoon: boolean;
  startedFromKept: boolean;
  again: () => void;
};
type Failure = SharedRead<unknown>['failure'];

const STALE_INTERVALS = 3;
const MIN_STALE_MS = 30_000;
const NOT_OFFERED_RETRY_MS = 60_000;
const QUIET_LIVE_MS = 15_000;
const CANCEL_RECONCILE_TTL_MS = 10_000;
/** What an account holds changes on other devices too, so an answer about it speaks for now only this long. */
const SURE_MS = 10_000;
const RECONCILE_POLL_MS = 150;
const MAX_RECONCILE_POLLS = 4;
const KEPT_MOST = 40;
const AHEAD_AT_ONCE = 4;
export { READ_STALE };

const entries = new Map<string, Entry>();
const answers = new WeakMap<object, Entry>();
const activityWatchers = new Set<() => void>();
const confirmedCancels = new Map<string, Map<string, { expiresAt: number; fastRetries: number }>>();
const NOTHING_YET: SharedRead<never> = { data: null, failure: null, reload: () => undefined, live: false };

function pruneCancels(ownerLower: string, now: number): Map<string, { expiresAt: number; fastRetries: number }> | null {
  const map = confirmedCancels.get(ownerLower);
  if (!map) return null;
  for (const [id, meta] of map) {
    if (meta.expiresAt <= now) map.delete(id);
  }
  if (map.size === 0) {
    confirmedCancels.delete(ownerLower);
    return null;
  }
  return map;
}

/** An order placed on the exchange's own site often has no client id. Its cancel names it by the exchange's number. */
function orderNamesLower(row: unknown): readonly string[] {
  const names = plain(row) ? [row.venueClientOrderId, row.venueOrderId] : [];
  return names.flatMap((name) => (typeof name === 'string' && name !== '' ? [name.toLowerCase()] : []));
}

function filterConfirmedCancels(
  data: unknown,
  ids: Map<string, { expiresAt: number; fastRetries: number }>,
): { data: unknown; removed: boolean } {
  if (!plain(data) || !Array.isArray(data.value)) return { data, removed: false };
  const kept = data.value.filter((row) => !orderNamesLower(row).some((id) => ids.has(id)));
  if (kept.length === data.value.length) return { data, removed: false };
  return { data: { ...data, value: kept }, removed: true };
}

function reconcileOpenOrdersFromRead(key: string, data: unknown): { data: unknown; retry: boolean } {
  if (!key.toLowerCase().startsWith('o:')) return { data, retry: false };
  const ownerLower = key.slice(2).toLowerCase();
  const ids = pruneCancels(ownerLower, Date.now());
  if (!ids || !plain(data) || !Array.isArray(data.value)) return { data, retry: false };
  const present = new Set(data.value.flatMap(orderNamesLower));
  let retry = false;
  for (const [id, meta] of ids) {
    if (!present.has(id)) {
      ids.delete(id);
    } else if (meta.fastRetries < MAX_RECONCILE_POLLS) {
      meta.fastRetries += 1;
      retry = true;
    }
  }
  if (ids.size === 0) {
    confirmedCancels.delete(ownerLower);
    return { data, retry: false };
  }
  return { data: filterConfirmedCancels(data, ids).data, retry };
}

/**
 * Reconciles `o:<owner>` immediately after the venue itself returned `{ definite: true, accepted: true }` for a cancel,
 * preventing eventually-consistent open-orders polls (e.g. `cancelVisibleNextPoll` or exchange info lag) from leaving
 * an already-cancelled order on screen until the next 2 s poll.
 */
export function reconcileCanceledOrders(owner: string, venueClientOrderIds: readonly string[]): void {
  const ownerLower = owner.toLowerCase();
  if (!ownerLower) return;
  const clean = venueClientOrderIds.map((id) => id.trim().toLowerCase()).filter((id) => id !== '');
  if (clean.length === 0) return;
  const now = Date.now();
  let ids = pruneCancels(ownerLower, now);
  if (!ids) {
    ids = new Map();
    confirmedCancels.set(ownerLower, ids);
  }
  for (const id of clean) ids.set(id, { expiresAt: now + CANCEL_RECONCILE_TTL_MS, fastRetries: 0 });
  const targetKey = `o:${ownerLower}`;
  for (const entry of entries.values()) {
    if (entry.key.toLowerCase() !== targetKey) continue;
    const current = newestOf(entry);
    const filtered = filterConfirmedCancels(current, ids);
    if (filtered.removed) publish(entry, filtered.data, entry.snapshot.failure);
  }
}

let lookedSince = 0;
const lookers = new Set<() => void>();
/**
 * Whether what was read about an account at this moment, by this computer's clock, still says what is there. It doesn't once it is old, nor when nobody
 * looked in between: the page was out of sight, the computer slept or the line was gone. Whoever says that something isn't there asks this first.
 */
export function speaksForNow(readAt: number): boolean {
  const now = Date.now();
  // this computer's clock was put back
  if (lookedSince > now) lookedSince = 0;
  return readAt >= lookedSince && now - readAt < SURE_MS;
}
/** Hears when nothing that was read before speaks for now any more. The account is being asked for at that moment. */
export function onLookAgain(hear: () => void): () => void {
  lookers.add(hear);
  return () => void lookers.delete(hear);
}
const isAccountKey = (key: string): boolean => /^(?:p|o|b|perps-account-summary):/.test(key);

const isAccountActivityKey = (key: string): boolean => key.startsWith('o:') || key.startsWith('p:');
const isEmptyValueList = (data: unknown): boolean =>
  typeof data === 'object' && data !== null && 'value' in data && Array.isArray(data.value) && data.value.length === 0;
const notifyActivity = (key: string) => {
  if (!isAccountActivityKey(key)) return;
  for (const watcher of activityWatchers) watcher();
};
const watchActivity = (watcher: () => void) => {
  activityWatchers.add(watcher);
  return () => void activityWatchers.delete(watcher);
};
function isAccountFlat(owner: string | null): boolean {
  if (!owner) return false;
  const orders = entries.get(`o:${owner}`)?.snapshot;
  const positions = entries.get(`p:${owner}:true`)?.snapshot;
  return (
    orders !== undefined &&
    positions !== undefined &&
    orders.failure === null &&
    positions.failure === null &&
    isEmptyValueList(orders.data) &&
    isEmptyValueList(positions.data)
  );
}
export function useAccountPollMs(owner: string | null): number {
  const flat = useSyncExternalStore(
    watchActivity,
    () => isAccountFlat(owner),
    () => false,
  );
  return flat ? VENUE_IDLE_POLL_MS : VENUE_POLL_MS;
}

const watchBalanceCadence = (watcher: () => void) => {
  const stopActivity = watchActivity(watcher);
  const stopLive = watchAccountStreamLive(watcher);
  return () => {
    stopActivity();
    stopLive();
  };
};

/**
 * Balances drop to the idle cadence only while a live venue account stream is pushing clearinghouse/spot/fill updates.
 * Without a live stream, balances stay at VENUE_POLL_MS (2 s) so external fills and incoming funds are never delayed.
 */
export function useAccountBalancePollMs(owner: string | null): number {
  const slow = useSyncExternalStore(
    watchBalanceCadence,
    () => isAccountFlat(owner) && isAccountStreamLive(owner),
    () => false,
  );
  return slow ? VENUE_IDLE_POLL_MS : VENUE_POLL_MS;
}

const pageHidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';

type Kept = { readonly goodAt: number; readonly snapshot: SharedRead<unknown> };
const lastAnswers = new Map<string, Kept>();
type Ahead = { readonly controller: AbortController; readonly answer: Promise<ApiResult<unknown> | null> };
const readingAhead = new Map<string, Ahead>();

function keepLastAnswer(key: string, data: unknown, goodAt: number) {
  lastAnswers.delete(key);
  lastAnswers.set(key, { goodAt, snapshot: { ...NOTHING_YET, data } });
  for (const oldest of lastAnswers.keys()) {
    if (lastAnswers.size <= KEPT_MOST) return;
    lastAnswers.delete(oldest);
  }
}

function lastAnswerOf(key: string): Kept | null {
  const kept = lastAnswers.get(key);
  return kept && Date.now() - kept.goodAt <= MIN_STALE_MS ? kept : null;
}

export function forgetLastAnswers() {
  lastAnswers.clear();
  for (const { controller } of readingAhead.values()) controller.abort();
  readingAhead.clear();
}

export function readAhead<T>(key: string, load: Load<T>): void {
  if (entries.has(key) || readingAhead.has(key) || lastAnswerOf(key) !== null) return;
  for (const [older, { controller }] of readingAhead) {
    if (readingAhead.size < AHEAD_AT_ONCE) break;
    controller.abort();
    readingAhead.delete(older);
  }
  const controller = new AbortController();
  const ahead: Ahead = { controller, answer: load(controller.signal) };
  readingAhead.set(key, ahead);
  void ahead.answer
    .then((result) => {
      if (readingAhead.get(key) === ahead && result?.ok) keepLastAnswer(key, result.data, Date.now());
    })
    .catch(() => undefined)
    .finally(() => {
      if (readingAhead.get(key) === ahead) readingAhead.delete(key);
    });
}

function takeAhead(key: string, signal: AbortSignal): Ahead['answer'] | undefined {
  const ahead = readingAhead.get(key);
  if (!ahead) return undefined;
  readingAhead.delete(key);
  signal.addEventListener('abort', () => ahead.controller.abort(), { once: true });
  return ahead.answer;
}

let market: LiveMarket = liveMarket;

export function setLiveMarketForTests(next: LiveMarket): LiveMarket {
  const was = market;
  market = next;
  return was;
}

export const watchLive: LiveMarket['watch'] = (channel, watcher) => market.watch(channel, watcher);

export type VenueReadOverride = (load: Load<unknown>, key: string) => SharedRead<unknown>;
export const VenueReadContext = createContext<VenueReadOverride | null>(null);

/** What a read knows now. The same object until something changes. */
export const readSnapshot = (key: string): SharedRead<unknown> => entries.get(key)?.snapshot ?? NOTHING_YET;

/** Returns a fresh active or recently kept answer for `key` if younger than `maxAgeMs`, else `null`. */
export function readFreshAnswer<T>(key: string, maxAgeMs: number): T | null {
  const now = Date.now();
  const active = entries.get(key);
  if (active && active.goodAt !== null && now - active.goodAt < maxAgeMs && active.snapshot.data !== null) {
    return active.snapshot.data as T;
  }
  const kept = lastAnswers.get(key);
  if (kept && now - kept.goodAt < maxAgeMs && kept.snapshot.data !== null) {
    return kept.snapshot.data as T;
  }
  return null;
}

/** Gives every read inside only what is already known: nothing is asked for and no stream is opened. */
export const ONLY_WHAT_IS_KNOWN: VenueReadOverride = (_load, key) =>
  entries.get(key)?.snapshot ?? lastAnswerOf(key)?.snapshot ?? NOTHING_YET;

export function useVenueRead<T>(
  load: Load<T>,
  key: string | null,
  everyMs: number,
  live?: LiveRead<T>,
  retryMs = everyMs,
  keepsLastAnswer = false,
): SharedRead<T> {
  const override = useContext(VenueReadContext);
  const activeKey = override ? null : key;
  const now = { load: load as Load<unknown>, everyMs, retryMs, live: live as LiveRead<unknown> | undefined, keepsLastAnswer };
  const latest = useRef(now);
  latest.current = now;
  const subscribe = useCallback(
    (listener: () => void) => (activeKey === null ? () => undefined : attachRead(activeKey, latest, listener)),
    [activeKey],
  );
  const snapshot = useCallback(() => {
    if (activeKey === null) return NOTHING_YET as SharedRead<T>;
    const shared = entries.get(activeKey)?.snapshot ?? (keepsLastAnswer ? lastAnswerOf(activeKey)?.snapshot : undefined);
    return (shared ?? NOTHING_YET) as SharedRead<T>;
  }, [activeKey, keepsLastAnswer]);
  const liveResult = useSyncExternalStore(subscribe, snapshot, snapshot);
  useWhenSet(activeKey === null ? null : `${activeKey}:${everyMs}:${retryMs}`, () => {
    if (activeKey !== null) rescheduleCadence(activeKey);
  });
  return (override && key !== null ? override(load as Load<unknown>, key) : liveResult) as SharedRead<T>;
}

export function attachRead(key: string, subscriber: Subscriber, listener: () => void): () => void {
  let entry = entries.get(key);
  if (!entry) {
    const created: Entry = {
      key,
      subscribers: new Set(),
      listeners: new Set(),
      snapshot: NOTHING_YET,
      unpainted: null,
      paint: pacedPaint(() => publish(created, newestOf(created), null)),
      controller: null,
      timer: undefined,
      goodAt: null,
      expiry: undefined,
      doubts: undefined,
      unsure: false,
      asOf: null,
      asOfSeenAt: 0,
      clocks: new Set(),
      live: null,
      parked: false,
      pausedHidden: false,
      reconcileSoon: false,
      startedFromKept: false,
      again: () => undefined,
    };
    const kept = subscriber.current.keepsLastAnswer ? lastAnswerOf(key) : null;
    const data = kept?.snapshot.data ?? null;
    created.snapshot = { data, failure: null, reload: () => restart(created), live: false };
    entries.set(key, created);
    if (kept) {
      created.goodAt = kept.goodAt;
      created.startedFromKept = true;
      created.asOf = stampOf(data);
      if (typeof data === 'object' && data !== null) answers.set(data, created);
    }
    entry = created;
  }
  const own = entry;
  own.subscribers.add(subscriber);
  own.listeners.add(listener);
  if (own.goodAt !== null && own.expiry === undefined) arm(own);
  if (own.controller === null) start(own, own.goodAt === null ? 0 : own.goodAt + every(own) - Date.now());
  const live = subscriber.current.live;
  if (own.live === null && live) watch(own, live);
  unlink ??= watchTheLink();
  return () => {
    own.subscribers.delete(subscriber);
    own.listeners.delete(listener);
    if (own.subscribers.size > 0) return;
    const newest = newestOf(own);
    if (subscriber.current.keepsLastAnswer && newest !== null && own.goodAt !== null) keepLastAnswer(key, newest, own.goodAt);
    stop(own);
    clearTimeout(own.expiry);
    clearTimeout(own.doubts);
    own.live?.stop();
    own.live = null;
    own.paint.drop();
    if (entries.get(key) === own) {
      entries.delete(key);
      notifyActivity(key);
    }
    if (entries.size > 0) return;
    paceStartsAfresh();
    unlink?.();
    unlink = null;
  };
}

function scheduleNext(entry: Entry, waitMs: number) {
  clearTimeout(entry.timer);
  if (pageHidden()) {
    entry.timer = undefined;
    entry.pausedHidden = true;
    return;
  }
  entry.pausedHidden = false;
  entry.timer = setTimeout(entry.again, untilBeat(waitMs));
}

function rescheduleCadence(key: string) {
  const entry = entries.get(key);
  if (!entry || entry.controller === null || entry.parked || entry.goodAt === null) return;
  if (entry.timer === undefined && !entry.pausedHidden) return;
  const { failure } = entry.snapshot;
  const baseMs = every(entry, failure === null ? 'everyMs' : 'retryMs');
  const waitMs = isNotOffered(failure) ? Math.max(baseMs, NOT_OFFERED_RETRY_MS) : baseMs;
  arm(entry);
  if (entry.pausedHidden) return;
  scheduleNext(entry, Math.max(0, entry.goodAt + waitMs - Date.now()));
}

function start(entry: Entry, firstInMs = 0) {
  const controller = new AbortController();
  entry.controller = controller;
  entry.pausedHidden = false;
  const loop = async () => {
    expireIfOld(entry);
    await read(entry, controller.signal);
    if (controller.signal.aborted) return;
    if (entry.reconcileSoon) {
      entry.reconcileSoon = false;
      scheduleNext(entry, RECONCILE_POLL_MS);
      return;
    }
    if (entry.live?.up && entry.snapshot.data !== null) return park(entry, entry.live);
    const { failure } = entry.snapshot;
    const waitMs = every(entry, failure === null ? 'everyMs' : 'retryMs');
    scheduleNext(entry, isNotOffered(failure) ? Math.max(waitMs, NOT_OFFERED_RETRY_MS) : waitMs);
  };
  entry.again = () => {
    entry.timer = undefined;
    entry.parked = false;
    entry.pausedHidden = false;
    mayWait(controller.signal);
    void loop();
  };
  if (firstInMs > 0) scheduleNext(entry, firstInMs);
  else void loop();
}

function park(entry: Entry, live: NonNullable<Entry['live']>, firstMs = QUIET_LIVE_MS) {
  entry.parked = true;
  clearTimeout(entry.timer);
  if (pageHidden()) {
    entry.timer = undefined;
    entry.pausedHidden = true;
    return;
  }
  entry.pausedHidden = false;
  const readOnceQuiet = (ms: number) => {
    entry.timer = setTimeout(() => {
      if (pageHidden()) {
        entry.timer = undefined;
        entry.pausedHidden = true;
        return;
      }
      const quietFor = Date.now() - live.heardAt;
      if (quietFor >= QUIET_LIVE_MS) entry.again();
      else readOnceQuiet(Math.min(QUIET_LIVE_MS, QUIET_LIVE_MS - quietFor));
    }, ms);
  };
  readOnceQuiet(Math.max(1, firstMs));
}

function stop(entry: Entry) {
  entry.parked = false;
  entry.pausedHidden = false;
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

const SHOWN_BY: Readonly<Record<AccountPart, readonly string[]>> = {
  state: ['b:', 'p:', 'lev:', 'room:', 'perps-account-summary:', 'perps-account-history:', 'protections:'],
  orders: ['o:'],
  fills: ['f:'],
};

let skippingKey: string | null = null;

function readMoved(owner: string, part: AccountPart) {
  const who = owner.toLowerCase();
  for (const entry of entries.values()) {
    if (entry.key === skippingKey) continue;
    if (SHOWN_BY[part].some((shown) => `${entry.key.toLowerCase()}:`.startsWith(`${shown}${who}:`))) restart(entry);
  }
}

/**
 * Another account came to stand behind this address. All that was read about the one before goes in the same moment, also what was kept for whoever comes
 * back, and an answer about it that is still on its way finds nobody. Every read about an account names its address right after its own name.
 */
clearsWithAccount((owner) => {
  const about = (key: string): boolean => key.split(':')[1]?.toLowerCase() === owner;
  for (const key of Array.from(lastAnswers.keys())) if (about(key)) lastAnswers.delete(key);
  for (const [key, { controller }] of Array.from(readingAhead)) {
    if (!about(key)) continue;
    readingAhead.delete(key);
    controller.abort();
  }
  confirmedCancels.delete(owner);
  const emptied = [...entries.values()].filter(({ key }) => about(key));
  for (const entry of emptied) {
    clearTimeout(entry.expiry);
    clearTimeout(entry.doubts);
    entry.paint.drop();
    if (entry.live) entry.live.sinceRead = null;
    const { reload } = entry.snapshot;
    Object.assign(entry, {
      expiry: undefined,
      unpainted: null,
      goodAt: null,
      asOf: null,
      startedFromKept: false,
      reconcileSoon: false,
      unsure: false,
    });
    entry.snapshot = { data: null, failure: null, reload, live: false };
  }
  for (const entry of emptied) restart(entry);
  return () => {
    for (const entry of emptied) {
      for (const listener of Array.from(entry.listeners)) listener();
      for (const clock of Array.from(entry.clocks)) clock();
      notifyActivity(entry.key);
    }
  };
});

export function reloadAllVenueReads() {
  for (const entry of entries.values()) restart(entry);
}

/** All that was read about this account, and nothing beside it: what every market looks like, or how somebody signs in, is the same for another one. */
export function reloadAccountReads(owner: string) {
  const who = owner.toLowerCase();
  for (const entry of entries.values()) if (entry.key.toLowerCase().split(':').includes(who)) restart(entry);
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
  if (entry.live && entry.goodAt !== null) entry.live.sinceRead = null;
  try {
    const result = await (takeAhead(entry.key, signal) ?? newest.current.load(signal));
    if (signal.aborted) return;
    if (result === null) {
      entry.goodAt = null;
      publish(entry, null, null);
    } else if (result.ok) {
      const wasSilent = entry.snapshot.failure?.reason === 'unreachable';
      entry.goodAt = Date.now();
      entry.unsure = false;
      entry.startedFromKept = false;
      arm(entry);
      const reconciled = reconcileOpenOrdersFromRead(entry.key, result.data);
      entry.reconcileSoon = reconciled.retry;
      publish(entry, reconciled.data, null);
      if (wasSilent) answeredAgain();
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
  const live: NonNullable<Entry['live']> = { read, up: false, heardAt: 0, sinceRead: null, stop: () => undefined };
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
      publish(entry, newestOf(entry), entry.snapshot.failure);
      if (entry.parked) restart(entry);
    },
  });
}

function takeLive(entry: Entry, live: NonNullable<Entry['live']>, update: LiveUpdate, justRead = false) {
  const newest = newestOf(entry);
  if (newest === null) return;
  if (!justRead && live.read.skips?.(newest, update)) {
    if (entry.timer === undefined) return;
    restart(entry);
    live.sinceRead = update;
    return;
  }
  const next = live.read.apply(newest, update);
  if (next === undefined) return;
  live.up = true;
  live.heardAt = Date.now();
  if (entry.timer !== undefined && !entry.parked && !entry.startedFromKept) {
    clearTimeout(entry.timer);
    park(entry, live);
  }
  entry.goodAt = Date.now();
  entry.unsure = false;
  arm(entry);
  if (justRead) return publish(entry, next, null);
  entry.unpainted = next;
  entry.paint.ask();
}

const newestOf = (entry: Entry) => entry.unpainted ?? entry.snapshot.data;

const staleAfter = (entry: Entry) => Math.max(MIN_STALE_MS, STALE_INTERVALS * every(entry));
const fresh = (entry: Entry) => entry.goodAt !== null && Date.now() - entry.goodAt <= staleAfter(entry);

function expireIfOld(entry: Entry) {
  if (entry.snapshot.data === null || fresh(entry)) return;
  publish(entry, null, entry.snapshot.failure ?? { ok: false, reason: 'unreachable', code: READ_STALE, message: '' });
}

/** What it says stays, and says that it may have changed. A stream that is up would have told. */
function doubt(entry: Entry) {
  if (entry.unsure || !isAccountKey(entry.key) || entry.live?.up || entry.goodAt === null || speaksForNow(entry.goodAt)) return;
  entry.unsure = true;
  publish(entry, newestOf(entry), entry.snapshot.failure);
}

/** The page is seen again, or its line is back: nobody knows what happened to the account meanwhile, so all of it is asked for at once. */
function lookAgain() {
  const now = Date.now();
  if (lookedSince <= now && now - lookedSince < VENUE_POLL_MS) return;
  lookedSince = now;
  const all = [...entries.values()].filter(({ key }) => isAccountKey(key));
  for (const entry of all) {
    doubt(entry);
    restart(entry);
  }
  for (const hear of Array.from(lookers)) hear();
}

function arm(entry: Entry) {
  if (isAccountKey(entry.key)) {
    clearTimeout(entry.doubts);
    if (entry.goodAt !== null) entry.doubts = setTimeout(() => doubt(entry), Math.max(0, entry.goodAt + SURE_MS - Date.now()));
  }
  clearTimeout(entry.expiry);
  const remaining = entry.goodAt === null ? staleAfter(entry) : Math.max(0, entry.goodAt + staleAfter(entry) - Date.now());
  entry.expiry = setTimeout(() => {
    entry.expiry = undefined;
    expireIfOld(entry);
    if (entry.snapshot.data !== null) return arm(entry);
    if (!entry.parked) return;
    clearTimeout(entry.timer);
    entry.again();
  }, remaining + 1);
}

let unlink: (() => void) | null = null;
function watchTheLink(): () => void {
  let hiddenAt: number | null = pageHidden() ? Date.now() : null;
  const visibilityChanged = () => {
    if (pageHidden()) {
      hiddenAt ??= Date.now();
      for (const entry of entries.values()) {
        if (entry.timer !== undefined) {
          clearTimeout(entry.timer);
          entry.timer = undefined;
          entry.pausedHidden = true;
        }
      }
      return;
    }
    // shorter than the wait between two reads, nothing was missed
    if (hiddenAt !== null && Date.now() - hiddenAt >= VENUE_POLL_MS) lookAgain();
    hiddenAt = null;
    resumeHidden();
    catchUp();
  };
  const page = typeof document === 'undefined' ? null : document;
  page?.addEventListener('visibilitychange', visibilityChanged);
  const stopLink = watchLink((event) => {
    if (event !== 'woke' && event !== 'online') return;
    lookAgain();
    catchUp();
  });
  const stopMoves = watchAccountMoves(readMoved);
  return () => {
    stopMoves();
    page?.removeEventListener('visibilitychange', visibilityChanged);
    stopLink();
  };
}

function resumeHidden() {
  const now = Date.now();
  for (const entry of entries.values()) {
    if (!entry.pausedHidden || entry.controller === null) continue;
    entry.pausedHidden = false;
    if (entry.parked && entry.live) {
      const quietFor = now - entry.live.heardAt;
      if (quietFor >= QUIET_LIVE_MS) restart(entry);
      else park(entry, entry.live, QUIET_LIVE_MS - quietFor);
      continue;
    }
    const { failure } = entry.snapshot;
    const baseMs = every(entry, failure === null ? 'everyMs' : 'retryMs');
    const waitMs = isNotOffered(failure) ? Math.max(baseMs, NOT_OFFERED_RETRY_MS) : baseMs;
    const dueIn = entry.goodAt === null ? 0 : entry.goodAt + waitMs - now;
    if (dueIn <= 0) restart(entry);
    else entry.timer = setTimeout(entry.again, dueIn);
  }
}

function catchUp() {
  for (const entry of entries.values()) {
    const { failure } = entry.snapshot;
    if (failure === null && (entry.goodAt === null || fresh(entry))) continue;
    expireIfOld(entry);
    restart(entry);
  }
}

function lastSaidOf(entry: Entry, data: unknown, failure: Failure): unknown {
  if (data !== null || failure === null) return null;
  const newest = newestOf(entry);
  if (newest === null) return entry.snapshot.lastSaid ?? null;
  return plain(newest) && entry.asOf !== null ? { ...newest, asOf: entry.asOf } : newest;
}

function publish(entry: Entry, data: unknown, failure: Failure) {
  const lastSaid = lastSaidOf(entry, data, failure);
  entry.unpainted = null;
  entry.paint.drop();
  const before = entry.snapshot;
  const next = share(before.data, data, { stampAt: 'asOf' });
  const nextFailure = sameRefusal(before.failure, failure) ? before.failure : failure;
  const live = entry.live?.up === true;
  const unsure = entry.unsure && data !== null;
  const stamp = data === before.data ? entry.asOf : stampOf(data);
  if (next === before.data && nextFailure === before.failure && live === (before.live === true) && unsure === (before.unsure === true)) {
    if (stamp !== null && stamp !== entry.asOf) {
      stampWith(entry, stamp);
      for (const clock of entry.clocks) clock();
    }
    return;
  }
  stampWith(entry, stamp);
  if (typeof next === 'object' && next !== null) answers.set(next, entry);
  entry.snapshot = { data: next, failure: nextFailure, reload: before.reload, live, lastSaid, ...(unsure ? { unsure } : {}) };
  for (const listener of entry.listeners) listener();
  for (const clock of entry.clocks) clock();
  notifyActivity(entry.key);
  if (entry.key.startsWith('b:') && before.data !== null && next !== null && next !== before.data) {
    const owner = entry.key.slice(2);
    if (owner && owner !== 'null' && isAccountFlat(owner)) {
      skippingKey = entry.key;
      try {
        accountMoved(owner, 'state');
        accountMoved(owner, 'orders');
        accountMoved(owner, 'fills');
      } finally {
        skippingKey = null;
      }
    }
  }
}

function stampWith(entry: Entry, stamp: string | null) {
  if (stamp !== entry.asOf) entry.asOfSeenAt = Date.now();
  entry.asOf = stamp;
}

const stampOf = (data: unknown) => (plain(data) && typeof data.asOf === 'string' ? data.asOf : null);

export function freshAsOfNow(answer: { asOf: string }): string {
  const entry = answers.get(answer);
  return entry?.snapshot.data === answer ? (entry.asOf ?? answer.asOf) : answer.asOf;
}

export function answerIsYoungerThan(answer: { asOf: string } | null | undefined, ms: number): boolean {
  if (!answer) return false;
  const entry = answers.get(answer);
  const now = Date.now();
  if (entry?.snapshot.data !== answer) return now - Date.parse(answer.asOf) < ms;
  return now - Date.parse(entry.asOf ?? answer.asOf) < ms && now - entry.asOfSeenAt < ms;
}

export function useFreshAsOf(answer: { asOf: string } | null | undefined): string | null {
  return useClock(answer, (iso) => iso);
}

export function useFreshStep(answer: { asOf: string } | null | undefined, stepMs: number): number | null {
  return useClock(answer, (iso) => Math.floor(Date.parse(iso) / stepMs) * stepMs);
}

function useClock<V>(answer: { asOf: string } | null | undefined, pick: (iso: string) => V): V | null {
  // the same answer can get another read behind it, such as one that was read ahead: then the clock is that read's
  const entry = answer ? answers.get(answer) : undefined;
  const clock = useMemo(() => clockOf(answer, entry), [answer, entry]);
  const now = () => {
    const at = clock.asOf();
    return at === null ? null : pick(at);
  };
  return useSyncExternalStore(clock.watch, now, now);
}

/** The clock of the read an answer came from: it moves on while the figures stay the same. */
export function clockOf(
  answer: { asOf: string } | null | undefined,
  entry = answer ? answers.get(answer) : undefined,
): { asOf(): string | null; watch(changed: () => void): () => void } {
  return {
    asOf: () => (answer ? (entry && entry.snapshot.data === answer && entry.asOf ? entry.asOf : answer.asOf) : null),
    watch(changed) {
      if (!entry) return () => undefined;
      entry.clocks.add(changed);
      return () => void entry.clocks.delete(changed);
    },
  };
}
