import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import { answeredAgain, watchLink } from '../../../data/feed-link';
import { pageAway } from '../../../data/page-away';
import { paceStartsAfresh, pacedPaint, type PacedPaint } from '../../../data/paint-pace';
import { asksOnceConnected, clearsWithAccount, UNCONNECTED } from '../../../shared/account-stands';
import { accountMoved, watchAccountMoves, type AccountPart } from './account-moves';
import { READ_STALE, READS_HELD, VENUE_POLL_MS } from './poll';
import { plain, sameRefusal, share } from '../../../shared/same-answer';
import { standsAside } from '../../../shared/silent-line';
import { canWaitForPolls, mayWait, untilBeat } from '../../../shared/together';
import { heldReadSeconds, isNotOffered } from '../venue-api';
import { liveMarket, type LiveChannel, type LiveMarket, type LiveUpdate } from './live-market';

export type SharedRead<T> = {
  data: T | null;
  failure: Extract<ApiResult<T>, { ok: false }> | null;
  reload: () => void;
  live?: boolean;
  lastSaid?: T | null;
  /** The account or the last marks may have changed while away. Keep their time until a fresh answer comes. */
  unsure?: boolean;
};

export interface LiveRead<T> {
  readonly channel: LiveChannel;
  /** Optional bootstrap from a complete live snapshot before the first HTTP read returns. */
  readonly seed?: (update: LiveUpdate) => T | undefined;
  readonly apply: (read: T, update: LiveUpdate) => T | undefined;
  readonly skips?: (read: T, update: LiveUpdate) => boolean;
  /** Periodic full HTTP refresh while the live stream stays up, for fields the stream does not push. */
  readonly refreshMs?: number;
  /** While the whole says that a part of it is away, it is read at its own pace: the stream alone never says that everything is back. */
  readonly unsettled?: (read: T) => boolean;
}

type Answered = Awaited<ReturnType<Load<unknown>>>;
/** `againMs`: this answer won’t stand long, so it is asked for again after this and not at its usual turn. */
export type Load<T> = (signal: AbortSignal) => Promise<(ApiResult<T> & { readonly againMs?: number }) | null>;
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
  readAt: number | null;
  lastReadFailedAt: number | null;
  againMs: number | null;
  expiry: ReturnType<typeof setTimeout> | undefined;
  doubts: ReturnType<typeof setTimeout> | undefined;
  unsure: boolean;
  asOf: string | null;
  asOfSeenAt: number;
  clocks: Set<() => void>;
  live: { readonly read: LiveRead<unknown>; stop: () => void; up: boolean; heardAt: number; sinceRead: LiveUpdate | null } | null;
  parked: boolean;
  pausedHidden: boolean;
  livePausedHidden: boolean;
  reconcileSoon: boolean;
  startedFromKept: boolean;
  awaitingSeed: boolean;
  inFlight: boolean;
  startedAt: number;
  /** Asks the same once more beside the call that hangs. */
  beside: (() => void) | null;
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
/** A read that gave no answer for this long is asked once more beside the first. A service that comes back never answers what it was asked before it went. */
const HANGS_MS = 6_000;
const JUST_ASKED_MS = 1_000;
/** Services that take longer than this for an answer have too much to do: nothing is asked a second time then, because it would only make them slower. */
const BUSY_MS = 2_000;
/** How long answers take: the longest of the last few. Once nothing has answered for a while that is silence, and no longer a slow service. */
let takesMs = 0;
let answeredAt = 0;
const isSilence = (): boolean => Math.abs(Date.now() - answeredAt) > MIN_STALE_MS;
const isBusy = (): boolean => takesMs > BUSY_MS && !isSilence();
function noteAnswer(tookMs: number) {
  takesMs = Math.max(tookMs, isSilence() ? 0 : takesMs * 0.8);
  answeredAt = Date.now();
}
/** Only what somebody needs again within this long is asked twice: the others are dear, and nobody waits for them. */
const NEEDED_WITHIN_MS = 10_000;
const KEPT_MOST = 40;
const AHEAD_AT_ONCE = 4;
/** Two wake triggers (visibilitychange + feed-link woke + online) inside this window share one in-flight refresh instead of aborting each other. */
const WAKE_COALESCE_MS = 250;
/** Brief head start for an already-open live stream to deliver a full snapshot before firing a redundant HTTP fallback. */
const WS_SEED_WAIT_MS = 150;
/** Once a tab stays hidden this long, pause non-alert live streams so background windows stop decoding and diffing market ticks. */
const HIDE_LIVE_MS = 2_000;
export { READ_STALE };

const entries = new Map<string, Entry>();
const answers = new WeakMap<object, Entry>();
/**
 * Goes up with every change of what `readSnapshot` or `asOfOf` says, about any read, and before anybody is told. While it stands still nobody has to ask
 * them again. Whoever writes a `snapshot` or an `asOf`, or adds or removes an entry, raises it in the same breath.
 */
export const readChanges = { count: 0 };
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

const isEmptyValueList = (data: unknown): boolean =>
  typeof data === 'object' && data !== null && 'value' in data && Array.isArray(data.value) && data.value.length === 0;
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
      readAt: null,
      lastReadFailedAt: null,
      againMs: null,
      expiry: undefined,
      doubts: undefined,
      unsure: false,
      asOf: null,
      asOfSeenAt: 0,
      clocks: new Set(),
      live: null,
      parked: false,
      pausedHidden: false,
      livePausedHidden: false,
      reconcileSoon: false,
      startedFromKept: false,
      awaitingSeed: false,
      inFlight: false,
      startedAt: 0,
      beside: null,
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
    readChanges.count += 1;
    entry = created;
  }
  const own = entry;
  own.subscribers.add(subscriber);
  const before = own.snapshot;
  const keptGoodAt = own.goodAt;
  const live = subscriber.current.live;
  if (own.live === null && live) {
    if (liveHidden && pageAway() && !readUnseen.has(key)) {
      own.live = { read: live, up: false, heardAt: 0, sinceRead: null, stop: () => undefined };
      own.livePausedHidden = true;
    } else {
      watch(own, live);
    }
  }
  // Register listener after watch() so a synchronous cached replay updates snapshot without re-entering derive/link before unsub is stored.
  own.listeners.add(listener);
  if (own.snapshot !== before) {
    queueMicrotask(() => {
      if (own.listeners.has(listener)) listener();
    });
  }
  if (own.goodAt !== null && own.expiry === undefined) arm(own);
  if (own.controller === null) {
    const seededByWatch = own.live?.up === true && own.snapshot.data !== null && !own.startedFromKept && !behind(own) && !unsettled(own);
    const seedWait =
      !seededByWatch &&
      own.goodAt === null &&
      own.snapshot.failure === null &&
      own.live?.read.seed !== undefined &&
      market.isOpen?.() === true;
    own.awaitingSeed = seedWait;
    const firstInMs =
      keptGoodAt === null ? (seedWait ? WS_SEED_WAIT_MS : 0) : (own.startedFromKept ? keptGoodAt : own.goodAt!) + every(own) - Date.now();
    start(own, firstInMs, seededByWatch);
  }
  unlink ??= watchTheLink();
  return () => {
    own.subscribers.delete(subscriber);
    own.listeners.delete(listener);
    if (own.subscribers.size > 0) return;
    const newest = newestOf(own);
    if (subscriber.current.keepsLastAnswer) {
      if (newest !== null && own.goodAt !== null && own.snapshot.failure === null) keepLastAnswer(key, newest, own.goodAt);
      else lastAnswers.delete(key);
    }
    stop(own);
    clearTimeout(own.expiry);
    clearTimeout(own.doubts);
    own.live?.stop();
    own.live = null;
    own.livePausedHidden = false;
    own.paint.drop();
    if (entries.get(key) === own) {
      entries.delete(key);
      readChanges.count += 1;
    }
    if (entries.size > 0) return;
    paceStartsAfresh();
    unlink?.();
    unlink = null;
  };
}

/** What is read on while nobody looks, by key: a tab in the background that should ring an alert has to hear of it. Everything else rests there. */
const readUnseen = new Map<string, number>();
export function keepsReadingUnseen(...keys: string[]): () => void {
  for (const key of keys) {
    readUnseen.set(key, (readUnseen.get(key) ?? 0) + 1);
    const entry = entries.get(key);
    if (entry?.livePausedHidden && entry.live) {
      entry.livePausedHidden = false;
      watch(entry, entry.live.read);
    }
    if (entry?.pausedHidden && entry.controller !== null) restart(entry);
  }
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    for (const key of keys) {
      const left = (readUnseen.get(key) ?? 1) - 1;
      if (left > 0) readUnseen.set(key, left);
      else readUnseen.delete(key);
    }
  };
}

function scheduleNext(entry: Entry, waitMs: number) {
  clearTimeout(entry.timer);
  if (pageAway() && !readUnseen.has(entry.key)) {
    entry.timer = undefined;
    entry.pausedHidden = true;
    return;
  }
  entry.pausedHidden = false;
  entry.timer = setTimeout(entry.again, untilBeat(waitMs));
}

function start(entry: Entry, firstInMs = 0, parkNow = false) {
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
    if (entry.live?.up && entry.snapshot.data !== null && !behind(entry) && !unsettled(entry)) {
      const firstMs =
        entry.snapshot.failure === null && entry.goodAt !== null
          ? Math.min(QUIET_LIVE_MS, Math.max(every(entry), QUIET_LIVE_MS - (Date.now() - entry.goodAt)))
          : QUIET_LIVE_MS;
      return park(entry, entry.live, firstMs);
    }
    const { failure } = entry.snapshot;
    const waitMs = failure === null ? (entry.againMs ?? every(entry)) : every(entry, 'retryMs');
    // Five minutes between complete histories left Home waiting just as long for a price the venue
    // was still fetching. Let the missing markets rejoin the next group after the hold. Leave a
    // beat for rounding down, and space out retries even when the venue says just one second.
    const held = failure && entry.key.startsWith('next-past:') ? heldReadSeconds(failure) : null;
    if (held !== null && held * 1_000 < waitMs) {
      scheduleNext(entry, Math.max(12_000, held * 1_000 + VENUE_POLL_MS));
      return;
    }
    scheduleNext(entry, isNotOffered(failure) ? Math.max(waitMs, NOT_OFFERED_RETRY_MS) : waitMs);
  };
  entry.again = () => {
    entry.timer = undefined;
    entry.parked = false;
    entry.pausedHidden = false;
    const wasAwaitingSeed = entry.awaitingSeed;
    entry.awaitingSeed = false;
    if (!wasAwaitingSeed) mayWait(controller.signal);
    void loop();
  };
  if (parkNow && entry.live?.up && entry.snapshot.data !== null && !behind(entry) && !unsettled(entry)) {
    const left = standsFor(entry.live, entry);
    if (left > 0) {
      park(entry, entry.live, left);
      return;
    }
  }
  if (firstInMs > 0) scheduleNext(entry, firstInMs);
  else void loop();
}

const nextRefreshAt = (entry: Entry, refreshMs: number): number =>
  // a clock that was put back makes the last read one of the future: it is read again now
  entry.readAt === null || Date.now() < entry.readAt ? 0 : entry.readAt + refreshMs;
/** The stream brings only a part of this answer, and the last read of the whole failed. Until one succeeds, the stream doesn't make it young again. */
const behind = (entry: Entry): boolean => entry.live?.read.refreshMs !== undefined && entry.lastReadFailedAt !== null;
const unsettled = (entry: Entry): boolean => entry.live?.read.unsettled?.(newestOf(entry)) === true;
/** How long a live answer still stands before it is read again: the stream went quiet, or what it doesn't bring is due. */
function standsFor({ read, heardAt }: NonNullable<Entry['live']>, entry: Entry): number {
  const now = Date.now();
  const refreshIn = read.refreshMs === undefined ? Infinity : nextRefreshAt(entry, read.refreshMs) - now;
  return Math.min(QUIET_LIVE_MS - (now - heardAt), refreshIn);
}

function park(entry: Entry, live: NonNullable<Entry['live']>, firstMs = QUIET_LIVE_MS) {
  entry.parked = true;
  clearTimeout(entry.timer);
  if (pageAway()) {
    entry.timer = undefined;
    entry.pausedHidden = true;
    return;
  }
  entry.pausedHidden = false;
  const readOnceQuiet = (ms: number) => {
    entry.timer = setTimeout(() => {
      if (pageAway()) {
        entry.timer = undefined;
        entry.pausedHidden = true;
        return;
      }
      const left = standsFor(live, entry);
      if (left <= 0) entry.again();
      else readOnceQuiet(Math.min(QUIET_LIVE_MS, left));
    }, ms);
  };
  readOnceQuiet(Math.max(1, firstMs));
}

function stop(entry: Entry) {
  entry.parked = false;
  entry.pausedHidden = false;
  entry.awaitingSeed = false;
  entry.inFlight = false;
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

/** The record is asked for this long after a fill, so that the fills of one order bring it once, and never twice within `RECORD_GAP_MS`. */
const RECORD_AFTER_MS = 500;
const RECORD_GAP_MS = 10_000;
const recordAsks = new Map<string, { readonly timer: ReturnType<typeof setTimeout> | undefined; readonly at: number }>();

const rowsOf = (data: unknown): readonly unknown[] => (plain(data) && Array.isArray(data.value) ? data.value : []);
const fillIdOf = (row: unknown): unknown => (plain(row) ? row.fillId : undefined);
const sameFill = (a: unknown, b: unknown): boolean => a === b || fillIdOf(a) === fillIdOf(b);

/** Whether `now` names a fill that `before` doesn't, wherever it stands. An account can have thousands: only the rows between the common top and end are looked up. */
function bringsFill(before: readonly unknown[], now: readonly unknown[]): boolean {
  if (before === now) return false;
  let top = 0;
  while (top < now.length && top < before.length && sameFill(before[top], now[top])) top += 1;
  let end = now.length;
  const gone = before.length - now.length;
  while (end > top && end + gone > 0 && sameFill(before[end + gone - 1], now[end - 1])) end -= 1;
  if (end === top) return false;
  const fresh = new Set<unknown>();
  for (let at = top; at < end; at += 1) fresh.add(fillIdOf(now[at]));
  fresh.delete(undefined);
  for (let at = 0; at < before.length && fresh.size > 0; at += 1) fresh.delete(fillIdOf(before[at]));
  return fresh.size > 0;
}

/**
 * A new fill changes what the account made, and that also needs the exchange's own record, which is dear and otherwise read once a minute. Until it was
 * read again the day's result could only say "Checking…" (intafaced#19868).
 */
function askRecordAfterFill(key: string, before: unknown, now: unknown) {
  if (!key.startsWith('f:') || before === null || now === null) return;
  if (before === now || !bringsFill(rowsOf(before), rowsOf(now))) return;
  const owner = key.split(':')[1]?.toLowerCase();
  const last = owner ? recordAsks.get(owner) : undefined;
  if (!owner || last?.timer !== undefined) return;
  const ask = () => {
    recordAsks.set(owner, { timer: undefined, at: Date.now() });
    for (const entry of entries.values()) if (entry.key.toLowerCase().startsWith(`perps-account-history:${owner}:`)) restart(entry);
  };
  // this computer's clock was put back: then the time since the last one isn't known, and it doesn't hold this one up
  const since = last && last.at <= Date.now() ? Date.now() - last.at : Infinity;
  recordAsks.set(owner, { timer: setTimeout(ask, Math.max(RECORD_AFTER_MS, RECORD_GAP_MS - since)), at: last?.at ?? 0 });
}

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
      readAt: null,
      lastReadFailedAt: null,
      asOf: null,
      startedFromKept: false,
      reconcileSoon: false,
      unsure: false,
    });
    entry.snapshot = { data: null, failure: null, reload, live: false };
  }
  readChanges.count += 1;
  for (const entry of emptied) restart(entry);
  return () => {
    for (const entry of emptied) {
      for (const listener of Array.from(entry.listeners)) listener();
      for (const clock of Array.from(entry.clocks)) clock();
    }
  };
});

export function reloadAllVenueReads() {
  for (const entry of entries.values()) restart(entry);
}

/** An order cannot change another coin's past prices. The compact read asks for whole history, but a fallback candle array may lack its newest minutes. */
function currentOtherChart(entry: Entry, asset: string): boolean {
  const other = /^next-past:([A-Z0-9]+)-(?:PERP|USDC) (?:15m|30m|2h|1d)$/.exec(entry.key)?.[1];
  if (!other || other === asset) return false;
  const data = entry.snapshot.data;
  const value = plain(data) ? data.value : null;
  if (!plain(value) || typeof value.close !== 'string' || !value.close) return false;
  return keepsItsTurn(entry);
}

/** It was read well not long ago, and its next turn is set. */
function keepsItsTurn(entry: Entry): boolean {
  if (entry.live || entry.inFlight || entry.startedFromKept || entry.lastReadFailedAt !== null || entry.snapshot.failure || !fresh(entry))
    return false;
  return entry.timer !== undefined && nextRefreshAt(entry, every(entry)) > Date.now();
}

/**
 * What an order can't change: money that came or went, who may act for them, other accounts, and what a withdrawal costs. The exchange counts each of these
 * ten times as dear as a position, and read after every order they used up its minute, so that the next close was declined (intafaced#23141).
 */
const NOT_BY_AN_ORDER =
  /^next-(?:arrivals|departures|deposits|withdrawals|withdrawal-terms|own-moves|vaults|programs|our-programs|sub-accounts-used|builder-fee):/;

export function reloadAfterOrder(market: string) {
  const asset = /^([A-Z0-9]+)-PERP$/.exec(market)?.[1];
  for (const entry of entries.values()) {
    const stays = (NOT_BY_AN_ORDER.test(entry.key) && keepsItsTurn(entry)) || (asset !== undefined && currentOtherChart(entry, asset));
    if (!stays) restart(entry);
  }
}

/** All that was read about this account, and nothing beside it: what every market looks like, or how somebody signs in, is the same for another one. */
export function reloadAccountReads(owner: string) {
  const who = owner.toLowerCase();
  for (const entry of entries.values()) if (entry.key.toLowerCase().split(':').includes(who)) restart(entry);
}

// What was asked before the wallet was connected is answered as of then, so that answer isn't waited for either.
asksOnceConnected((who) => {
  for (const entry of entries.values()) {
    const wasTold = entry.snapshot.failure?.code === UNCONNECTED;
    if (!wasTold && !(entry.inFlight && entry.key.toLowerCase().split(':').includes(who))) continue;
    if (wasTold) publish(entry, newestOf(entry), null);
    restart(entry);
  }
});

/** A possible price alert is a hint only. Leave requests in progress, failed reads on backoff and hidden tabs alone. */
export const refreshForAlert = (user: string) => askQuietly(...['watched', 'rang', 'inbox'].map((name) => `next-${name}:${user}`));
export function askQuietly(...keys: string[]) {
  if (pageAway()) return;
  for (const key of keys) {
    const entry = entries.get(key);
    if (entry && !entry.inFlight && entry.snapshot.failure === null) restart(entry);
  }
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

const silent = (failure: Failure): boolean => failure?.reason === 'unreachable';

/** No answer. What it said last stays for as long as it is fresh, with why nothing newer came. */
function missed(entry: Entry, failure: NonNullable<Failure>) {
  entry.lastReadFailedAt = Date.now();
  if (failure.code === READS_HELD) return;
  if (shutOut(entry, failure)) entry.goodAt = null;
  publish(entry, fresh(entry) ? newestOf(entry) : null, failure);
}

/**
 * The first answer. A call that hangs holds nothing up: the same is asked again beside it, by itself never more than two at a time, and whichever answers first
 * counts. None is ended early while anything answers, so a service that is only slow still gets its answer in (a dead line: `shared/silent-line.ts`). Only
 * silence waits for the other one, and says meanwhile that nobody answered. When something else has just answered again (`beside`) one more goes, also of
 * what is large or dear.
 */
function firstAnswer(entry: Entry, load: Load<unknown>, signal: AbortSignal, take: (answer: Answered, second: boolean) => void) {
  const byItself = !entry.live && every(entry, 'retryMs') <= NEEDED_WITHIN_MS;
  return new Promise<void>((resolve, reject) => {
    const open = new Set<AbortController>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let askedAt = 0;
    const settle = (tell: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stopped);
      if (entry.beside === beside) entry.beside = null;
      const left = [...open];
      open.clear();
      for (const one of left) one.abort();
      try {
        tell();
        resolve();
      } catch (error) {
        reject(error instanceof Error ? error : new Error('no answer'));
      }
    };
    const stopped = () => settle(() => undefined);
    const beside = (most = 3) => {
      if (open.size < most && !isBusy() && Date.now() - askedAt >= JUST_ASKED_MS) ask(load, true);
    };
    const again = () => {
      timer = setTimeout(() => {
        // First the next turn: asking sets it anew, and the other way round it would leave one behind that nothing ends.
        again();
        // out of sight nobody waits for it: what was asked may still answer
        if (!pageAway()) beside(2);
      }, HANGS_MS);
    };
    const ask = (send: Load<unknown>, second: boolean) => {
      const own = new AbortController();
      standsAside(own.signal);
      if (second || canWaitForPolls(signal)) mayWait(own.signal);
      open.add(own);
      const from = Date.now();
      askedAt = from;
      if (byItself) {
        clearTimeout(timer);
        again();
      }
      const failed = (error: unknown) => {
        if (!open.delete(own) || open.size > 0) return;
        settle(() => {
          throw error;
        });
      };
      try {
        send(own.signal).then((result) => {
          if (!open.delete(own)) return;
          if (open.size > 0 && result !== null && !result.ok && silent(result)) return missed(entry, result);
          if (result?.ok) noteAnswer(Date.now() - from);
          // in the same breath as it came: a screen that waits for it isn't kept a turn longer
          settle(() => take(result, second));
        }, failed);
      } catch (error) {
        failed(error);
      }
    };
    entry.beside = beside;
    signal.addEventListener('abort', stopped, { once: true });
    const ahead = takeAhead(entry.key, signal);
    ask(ahead ? () => ahead : load, false);
  });
}

function take(entry: Entry, result: Answered) {
  entry.againMs = (result?.ok && result.againMs) || null;
  if (result === null) {
    entry.goodAt = null;
    entry.readAt = null;
    entry.lastReadFailedAt = null;
    publish(entry, null, null);
  } else if (result.ok) {
    const now = Date.now();
    const reconciled = reconcileOpenOrdersFromRead(entry.key, result.data);
    entry.reconcileSoon = reconciled.retry;
    const overtook = entry.live?.sinceRead;
    const seeded = entry.live?.read.seed !== undefined;
    // Causal order (no client-vs-server clock comparison): if a live snapshot arrived while HTTP was in flight,
    // merge HTTP metadata with the newer live snapshot once and preserve the live snapshot's true age.
    if (seeded && entry.live?.up && overtook) {
      entry.live.sinceRead = null;
      const merged = entry.live.read.apply(reconciled.data, overtook);
      if (merged !== undefined) {
        const at = overtook.at > 0 ? Math.min(overtook.at, now) : now;
        entry.live.heardAt = at;
        entry.goodAt = at;
        entry.readAt = now;
        entry.lastReadFailedAt = null;
        entry.unsure = false;
        entry.startedFromKept = false;
        arm(entry);
        publish(entry, merged, null);
        return;
      }
    }
    entry.goodAt = now;
    entry.readAt = now;
    entry.lastReadFailedAt = null;
    entry.unsure = false;
    entry.startedFromKept = false;
    arm(entry);
    if (entry.live?.read.refreshMs !== undefined && overtook?.ch === 'marks') {
      // Merge against the actual HTTP timestamp, before sharing can reuse a listing with an older stamp.
      // A subscriber must never see the cached price between the refresh and the newer live mark.
      const merged = entry.live.read.apply(reconciled.data, overtook);
      if (merged !== undefined) {
        entry.live.up = true;
        entry.live.heardAt = now;
      }
      return publish(entry, merged ?? reconciled.data, null);
    }
    publish(entry, reconciled.data, null);
    if (entry.live && overtook) {
      if (entry.live.read.refreshMs === undefined) entry.live.sinceRead = null;
      takeLive(entry, entry.live, overtook, true);
    }
  } else missed(entry, result);
}

async function read(entry: Entry, signal: AbortSignal) {
  let newest: Subscriber | undefined;
  for (const subscriber of entry.subscribers) newest = subscriber;
  if (!newest) return;
  entry.awaitingSeed = false;
  if (entry.live && entry.live.read.refreshMs === undefined) entry.live.sinceRead = null;
  entry.inFlight = true;
  entry.startedAt = Date.now();
  let isBack = false;
  try {
    await firstAnswer(entry, newest.current.load, signal, (result, second) => {
      if (signal.aborted) return;
      isBack = result?.ok === true && (second || silent(entry.snapshot.failure));
      take(entry, result);
    });
  } catch {
    if (!signal.aborted) entry.lastReadFailedAt = Date.now();
    return;
  } finally {
    if (entry.controller?.signal === signal) entry.inFlight = false;
    if (isBack) answeredAgain();
  }
}

type Marks = Extract<LiveUpdate, { ch: 'marks' }>;
type MutableMarks = {
  readonly ch: 'marks';
  whole: boolean;
  readonly marks: Map<string, string | null>;
  readonly times: Map<string, number>;
  at: number;
};
/** All that the stream says of the marks now, each with the moment it is from. A whole list without a mark that was there has taken that mark back. */
function mergeSinceRead(known: Marks | null, next: Marks): Marks {
  // `live.sinceRead` is owned exclusively by this entry; mutate in place instead of cloning two ~400-entry Maps on every tick.
  const target: MutableMarks =
    known && known.marks instanceof Map && known.times instanceof Map
      ? (known as MutableMarks)
      : { ch: 'marks', whole: false, marks: new Map(known?.marks), times: new Map(known?.times), at: next.at };
  const put = (symbol: string, mark: string | null) => {
    target.marks.set(symbol, mark);
    target.times.set(symbol, next.at);
  };
  if (next.whole) for (const symbol of target.marks.keys()) put(symbol, null);
  for (const [symbol, mark] of next.marks) put(symbol, mark);
  target.whole = next.whole || target.whole;
  target.at = next.at;
  return target;
}

function watch(entry: Entry, read: LiveRead<unknown>) {
  const live: NonNullable<Entry['live']> = { read, up: false, heardAt: 0, sinceRead: null, stop: () => undefined };
  entry.live = live;
  const down = () => {
    if (entry.live !== live) return;
    live.sinceRead = null;
    if (!live.up) {
      if (entry.awaitingSeed) restart(entry);
      return;
    }
    live.up = false;
    publish(entry, newestOf(entry), entry.snapshot.failure);
    if (entry.parked || (entry.inFlight && live.read.seed !== undefined && entry.goodAt !== null && entry.goodAt > entry.startedAt)) {
      restart(entry);
    }
  };
  live.stop = market.watch(read.channel, {
    update: (update) => {
      if (entry.live !== live) return;
      if (read.refreshMs === undefined || update.ch !== 'marks') {
        live.sinceRead = update;
        return takeLive(entry, live, update);
      }
      // a whole list without a single mark carries nothing: the same as a stream that is away
      if (update.whole && update.marks.size === 0) return down();
      const known = live.sinceRead?.ch === 'marks' ? live.sinceRead : null;
      if (known && update.at < known.at) return;
      const merged = mergeSinceRead(known, update);
      live.sinceRead = merged;
      // Keep deltas for the pending read. One changed market cannot renew the others after a pause.
      if (entry.unsure && !update.whole) return;
      takeLive(entry, live, update.whole ? merged : update);
    },
    down,
  });
}

function takeLive(entry: Entry, live: NonNullable<Entry['live']>, update: LiveUpdate, justRead = false) {
  const newest = newestOf(entry);
  if (newest === null) {
    if (!live.read.seed || (!justRead && behind(entry))) return;
    const now = Date.now();
    // Never bootstrap from a stale/replayed frame (e.g. after sleep) as if it were live.
    if (now - update.at >= QUIET_LIVE_MS) return;
    const seeded = live.read.seed(update);
    if (seeded === undefined) return;
    const at = Math.min(update.at, now);
    live.up = true;
    live.heardAt = at;
    entry.goodAt = at;
    entry.unsure = false;
    entry.startedFromKept = false;
    entry.awaitingSeed = false;
    arm(entry);
    if (entry.controller !== null && entry.timer !== undefined && !entry.parked && !unsettled(entry)) {
      clearTimeout(entry.timer);
      park(entry, live, standsFor(live, entry));
    }
    return publish(entry, seeded, null);
  }
  if (!justRead && behind(entry)) return;
  if (!justRead && live.read.skips?.(newest, update)) {
    if (entry.timer === undefined) return;
    restart(entry);
    live.sinceRead = update;
    return;
  }
  const now = Date.now();
  const seeded = live.read.seed !== undefined;
  if (seeded) {
    if (update.at <= 0 || now - update.at >= QUIET_LIVE_MS) return;
    // Never let an older cached replay replace a newer kept or live book (same browser clock: goodAt vs update.at).
    if (entry.goodAt !== null && (entry.startedFromKept ? update.at <= entry.goodAt : update.at < entry.goodAt)) return;
  }
  // When only the timestamp changed, publish kept the same object. A delayed mark must still
  // compete with the new timestamp. An unpainted update already carries its own time.
  const base =
    update.ch === 'marks' && newest === entry.snapshot.data && entry.asOf !== null && plain(newest) && newest.asOf !== entry.asOf
      ? { ...newest, asOf: entry.asOf }
      : newest;
  const next = live.read.apply(base, update);
  if (next === undefined) return;
  const at = seeded ? Math.min(update.at, now) : now;
  live.up = true;
  live.heardAt = at;
  if (seeded) entry.startedFromKept = false;
  if (entry.timer !== undefined && !entry.parked && !entry.startedFromKept && !unsettled(entry)) {
    clearTimeout(entry.timer);
    park(entry, live, standsFor(live, entry));
  }
  entry.goodAt = at;
  entry.unsure = false;
  arm(entry);
  if (justRead || entry.snapshot.data === null) return publish(entry, next, null);
  entry.unpainted = next;
  entry.paint.ask();
}

/** This person may not have this answer (any more): then nothing of an earlier one stays, whatever a public stream still says. */
const shutOut = (entry: Entry, failure: NonNullable<Failure>): boolean =>
  entry.live?.read.refreshMs !== undefined &&
  (failure.reason === 'unauthorized' || failure.reason === 'forbidden' || isVerifyFirst(failure));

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

const justStarted = (entry: Entry, now: number): boolean =>
  entry.inFlight && now >= entry.startedAt && now - entry.startedAt < WAKE_COALESCE_MS;

/** The page is seen again, or its line is back: nobody knows what happened to the account meanwhile, so all of it is asked for at once. */
function lookAgain() {
  const now = Date.now();
  if (lookedSince <= now && now - lookedSince < VENUE_POLL_MS) return;
  lookedSince = now;
  const all = [...entries.values()].filter(({ key }) => isAccountKey(key));
  for (const entry of all) {
    doubt(entry);
    if (!justStarted(entry, now)) restart(entry);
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
let liveHidden = false;
function pauseHiddenLive() {
  if (!pageAway()) return;
  liveHidden = true;
  for (const entry of entries.values()) {
    if (!entry.live || entry.livePausedHidden || readUnseen.has(entry.key)) continue;
    entry.livePausedHidden = true;
    entry.live.stop();
    entry.live.stop = () => undefined;
    entry.live.up = false;
    entry.live.sinceRead = null;
    entry.unpainted = null;
    entry.paint.drop();
  }
}

function resumeHiddenLive() {
  liveHidden = false;
  const now = Date.now();
  for (const entry of entries.values()) {
    if (!entry.livePausedHidden) continue;
    entry.livePausedHidden = false;
    // Never let a price from before the live stream paused look live on the first frame back: date it immediately
    // until a fresh full snapshot or HTTP catch-up arrives.
    if (entry.snapshot.data !== null && !entry.unsure) {
      entry.unsure = true;
      publish(entry, newestOf(entry), entry.snapshot.failure);
    }
    const read = entry.live?.read;
    if (!read) continue;
    watch(entry, read);
    if (entry.controller === null || justStarted(entry, now)) continue;
    if (entry.live && !entry.live.up) {
      // Give the newly re-subscribed socket WS_SEED_WAIT_MS to deliver a snapshot before firing an HTTP fallback,
      // unless the read is already past QUIET_LIVE_MS (in which case catchUp / resumeHidden refreshes immediately).
      if (entry.goodAt !== null && now - entry.goodAt < QUIET_LIVE_MS) {
        entry.live.heardAt = now - QUIET_LIVE_MS + WS_SEED_WAIT_MS;
        entry.pausedHidden = true;
      } else {
        entry.live.heardAt = 0;
        entry.pausedHidden = true;
      }
    }
  }
}

function watchTheLink(): () => void {
  let hiddenAt: number | null = pageAway() ? Date.now() : null;
  let hideLiveTimer: ReturnType<typeof setTimeout> | undefined;
  const armHideLive = () => {
    if (hideLiveTimer !== undefined || liveHidden) return;
    hideLiveTimer = setTimeout(() => {
      hideLiveTimer = undefined;
      pauseHiddenLive();
    }, HIDE_LIVE_MS);
  };
  if (pageAway()) armHideLive();
  const visibilityChanged = () => {
    if (pageAway()) {
      hiddenAt ??= Date.now();
      for (const entry of entries.values()) {
        if (entry.timer !== undefined && !readUnseen.has(entry.key)) {
          clearTimeout(entry.timer);
          entry.timer = undefined;
          entry.pausedHidden = true;
        }
      }
      armHideLive();
      return;
    }
    clearTimeout(hideLiveTimer);
    hideLiveTimer = undefined;
    // shorter than the wait between two reads, nothing was missed
    if (hiddenAt !== null && Date.now() - hiddenAt >= VENUE_POLL_MS) lookAgain();
    hiddenAt = null;
    resumeHiddenLive();
    resumeHidden();
    catchUp();
  };
  const page = typeof document === 'undefined' ? null : document;
  page?.addEventListener('visibilitychange', visibilityChanged);
  const stopLink = watchLink((event) => {
    if (event === 'answered') return askSilentAgain();
    if (event === 'offline') return;
    lookAgain();
    catchUp();
  });
  const stopMoves = watchAccountMoves(readMoved);
  return () => {
    clearTimeout(hideLiveTimer);
    hideLiveTimer = undefined;
    liveHidden = false;
    stopMoves();
    page?.removeEventListener('visibilitychange', visibilityChanged);
    stopLink();
  };
}

/** Something answers again. What was silent beside it is asked now and not at its own turn, and so is what was asked before and still hangs. */
function askSilentAgain() {
  if (pageAway() || isBusy()) return;
  for (const entry of entries.values()) {
    if (entry.inFlight) entry.beside?.();
    else if (silent(entry.snapshot.failure)) restart(entry);
  }
}

function resumeHidden() {
  const now = Date.now();
  for (const entry of entries.values()) {
    if (!entry.pausedHidden || entry.controller === null) continue;
    entry.pausedHidden = false;
    if (justStarted(entry, now)) continue;
    if (entry.parked && entry.live) {
      const left = standsFor(entry.live, entry);
      if (left <= 0) restart(entry);
      else park(entry, entry.live, left);
      continue;
    }
    const { failure } = entry.snapshot;
    const baseMs = failure === null ? (entry.againMs ?? every(entry)) : every(entry, 'retryMs');
    const waitMs = isNotOffered(failure) ? Math.max(baseMs, NOT_OFFERED_RETRY_MS) : baseMs;
    const dueIn = entry.goodAt === null ? 0 : entry.goodAt + waitMs - now;
    if (dueIn <= 0) restart(entry);
    else entry.timer = setTimeout(entry.again, dueIn);
  }
}

function catchUp() {
  const now = Date.now();
  for (const entry of entries.values()) {
    const { failure } = entry.snapshot;
    // A public price list can stay cached through three reads. After a quiet stream, date the
    // last marks immediately on return, even when a refresh has already started.
    const marksDue = entry.live?.read.channel.ch === 'marks' && entry.goodAt !== null && now - entry.goodAt >= QUIET_LIVE_MS;
    if (marksDue && fresh(entry) && !entry.unsure && entry.snapshot.data !== null) {
      entry.unsure = true;
      publish(entry, newestOf(entry), failure);
    }
    if (!marksDue && failure === null && (entry.goodAt === null || fresh(entry))) continue;
    expireIfOld(entry);
    if (justStarted(entry, now)) continue;
    restart(entry);
  }
}

function lastSaidOf(entry: Entry, data: unknown, failure: Failure): unknown {
  if (data !== null || failure === null || shutOut(entry, failure)) return null;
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
      readChanges.count += 1;
      for (const clock of entry.clocks) clock();
    }
    return;
  }
  stampWith(entry, stamp);
  if (typeof next === 'object' && next !== null) answers.set(next, entry);
  entry.snapshot = { data: next, failure: nextFailure, reload: before.reload, live, lastSaid, ...(unsure ? { unsure } : {}) };
  readChanges.count += 1;
  for (const listener of entry.listeners) listener();
  for (const clock of entry.clocks) clock();
  askRecordAfterFill(entry.key, before.data, next);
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

/** When the figures of this answer were last said to be so: the time of the read it came from, which moves on while they stay the same. */
export function asOfOf(answer: { asOf: string } | null | undefined, entry = answer ? answers.get(answer) : undefined): string | null {
  if (!answer) return null;
  return entry && entry.snapshot.data === answer && entry.asOf ? entry.asOf : answer.asOf;
}

/** The clock of the read an answer came from: it moves on while the figures stay the same. */
export function clockOf(
  answer: { asOf: string } | null | undefined,
  entry = answer ? answers.get(answer) : undefined,
): { asOf(): string | null; watch(changed: () => void): () => void } {
  return {
    asOf: () => asOfOf(answer, entry),
    watch(changed) {
      if (!entry) return () => undefined;
      entry.clocks.add(changed);
      return () => void entry.clocks.delete(changed);
    },
  };
}
