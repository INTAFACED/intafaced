import type { Loadable } from '../../../data/types';

type DataClass = 'real_time' | 'delayed' | 'end_of_day';

type ChartDataChip =
  | 'loading'
  | 'live'
  | 'delayed'
  | 'end_of_day'
  | 'stale'
  | 'down'
  | 'halted'
  | 'not_open'
  | 'lifecycle_unavailable'
  | 'book_unavailable'
  | 'no_data'
  | 'class_unset'
  | 'class_unread'
  | 'threshold_unset'
  | 'tick_unread';

type FeedState = 'loading' | 'connected' | 'empty' | 'stale' | 'down';

export const TEST_EVIDENCE_PREFIX = 'local-test:';

export const STATE_POLL_MS = 10_000;

export interface LifecycleView {
  state: string;
  effectiveAt: number | null;
  evidenceRefs: readonly string[];
}

export interface BookHaltView {
  halted: boolean;
  venueHalted: boolean;
  haltedSinceMs: number | null;
  venueHaltedSinceMs: number | null;
}

interface OwnerValuesView {
  dataClass: DataClass | null;
  delayedBoundarySeconds: number | null;
  staleAgeSeconds: number | null;
}

export interface StatusInputs {
  now: number;
  serverClock: Loadable<number>;
  owner: Loadable<OwnerValuesView>;
  lifecycle: Loadable<LifecycleView>;
  bookHalt: Loadable<BookHaltView>;
  candles: Loadable<unknown>;
  lastTrade: Loadable<number | null>;
  lastTradeSeenMs?: number | null;
  /** When the market's own price feed stopped, as its venue reports it (its last tick); null or absent while it runs. */
  feedStoppedAtMs?: number | null;
  pollIntervalMs: number;
}

export interface DataStatus {
  chip: ChartDataChip;
  feed: FeedState;
  ageSeconds: number | null;
  feedAgeSeconds: number | null;
  lastTradeMs: number | null;
  state: string | null;
  stateSinceMs: number | null;
  thresholdSeconds: number | null;
  delayedBy: 'class' | 'age' | null;
  staleBy: 'feed' | 'age' | null;
  staleAgeSeconds: number | null;
  /** The last tick of a price feed its venue reports stopped, and its age in seconds; null while it runs. */
  feedStoppedAtMs: number | null;
  stoppedAgeSeconds: number | null;
  orderEntry: 'open' | 'refused';
  test: boolean;
}

const feedStaleAfterMs = (pollIntervalMs: number): number => pollIntervalMs * 2 + 1_000;

const isCurrent = <T>(read: Loadable<T>, now: number): read is Extract<Loadable<T>, { status: 'ready' }> =>
  read.status === 'ready' && now - read.asOf <= feedStaleAfterMs(STATE_POLL_MS);

export type TradeRefusal = 'loading' | 'lifecycle_unavailable' | 'halted' | 'not_open' | 'book_unavailable' | 'book_halted';

export function tradeRefusal(
  lifecycle: Loadable<LifecycleView>,
  bookHalt: Loadable<BookHaltView>,
  now: number,
): { code: TradeRefusal; state: string | null } | null {
  if (lifecycle.status === 'loading') return { code: 'loading', state: null };
  if (!isCurrent(lifecycle, now)) return { code: 'lifecycle_unavailable', state: null };
  if (lifecycle.data.state === 'HALTED') return { code: 'halted', state: 'HALTED' };
  if (lifecycle.data.state !== 'OPEN') return { code: 'not_open', state: lifecycle.data.state };
  if (bookHalt.status === 'loading') return { code: 'loading', state: null };
  if (!isCurrent(bookHalt, now)) return { code: 'book_unavailable', state: null };
  if (bookHalt.data.halted || bookHalt.data.venueHalted) return { code: 'book_halted', state: null };
  return null;
}

function feedOf(candles: Loadable<unknown>, pollIntervalMs: number, now: number): FeedState {
  if (candles.status === 'loading') return 'loading';
  if (candles.status === 'error' || candles.status === 'refused') return 'down';
  if (candles.status === 'empty') return 'empty';
  return now - candles.asOf >= feedStaleAfterMs(pollIntervalMs) ? 'stale' : 'connected';
}

export function dataStatus(input: StatusInputs): DataStatus {
  const { now, serverClock, owner, lifecycle, bookHalt, candles, lastTrade, pollIntervalMs } = input;
  const stoppedAt = input.feedStoppedAtMs ?? null;
  const lastTradeMs = lastTrade.status === 'ready' ? lastTrade.data : (input.lastTradeSeenMs ?? null);
  const offsetMs = serverClock.status === 'ready' ? serverClock.data : null;
  const serverNow = offsetMs === null ? null : now + offsetMs;
  const ageSeconds = lastTradeMs === null || serverNow === null ? null : Math.max(0, Math.floor((serverNow - lastTradeMs) / 1000));
  const feed = stoppedAt !== null ? 'down' : feedOf(candles, pollIntervalMs, now);
  const feedAgeSeconds = candles.status === 'ready' ? Math.max(0, Math.floor((now - candles.asOf) / 1000)) : null;
  const life = lifecycle.status === 'ready' ? lifecycle.data : null;
  const base = {
    feed,
    feedAgeSeconds,
    ageSeconds,
    lastTradeMs,
    state: life?.state ?? null,
    stateSinceMs: life?.effectiveAt ?? null,
    thresholdSeconds: owner.status === 'ready' ? owner.data.delayedBoundarySeconds : null,
    staleAgeSeconds: owner.status === 'ready' ? (owner.data.staleAgeSeconds ?? null) : null,
    test: life !== null && life.evidenceRefs.some((ref) => ref.startsWith(TEST_EVIDENCE_PREFIX)),
    delayedBy: null,
    staleBy: null,
    feedStoppedAtMs: stoppedAt,
    stoppedAgeSeconds: stoppedAt === null || serverNow === null ? null : Math.max(0, Math.floor((serverNow - stoppedAt) / 1000)),
  };
  const result = (value: ChartDataChip, orderEntry: 'open' | 'refused' = 'open'): DataStatus => ({ ...base, chip: value, orderEntry });

  const refusal = tradeRefusal(lifecycle, bookHalt, now);
  if (refusal?.code === 'lifecycle_unavailable' || refusal?.code === 'book_unavailable') {
    if (feed === 'down') return result('down', 'refused');
    if (feed === 'stale') return { ...result('stale', 'refused'), staleBy: 'feed' };
  }
  if (refusal !== null) {
    if (refusal.code === 'loading') return result('loading', 'refused');
    if (refusal.code === 'lifecycle_unavailable') return result('lifecycle_unavailable', 'refused');
    if (refusal.code === 'book_unavailable') return result('book_unavailable', 'refused');
    if (refusal.code === 'not_open') return result('not_open', 'refused');
    if (refusal.code === 'book_halted' && bookHalt.status === 'ready') {
      const book = bookHalt.data;
      const named = [book.halted ? book.haltedSinceMs : null, book.venueHalted ? book.venueHaltedSinceMs : null].filter(
        (ms): ms is number => ms !== null,
      );
      return { ...result('halted', 'refused'), stateSinceMs: named.length > 0 ? Math.min(...named) : null };
    }
    return result('halted', 'refused');
  }

  if (feed === 'down') return result('down');
  if (feed === 'stale') return { ...result('stale'), staleBy: 'feed' };
  if (feed === 'loading') return result('loading');
  if (feed === 'empty') return result('no_data');

  if (owner.status === 'loading') return result('loading');
  if (owner.status !== 'ready') return result('class_unread');
  const dataClass = owner.data.dataClass;
  if (dataClass === null) return result('class_unset');
  if (dataClass === 'end_of_day') return result('end_of_day');
  const staleAge = owner.data.staleAgeSeconds;
  const pastStaleAge = lastTrade.status === 'ready' && ageSeconds !== null && staleAge !== null && ageSeconds > staleAge;
  if (pastStaleAge) return { ...result('stale'), staleBy: 'age' };
  if (dataClass === 'delayed') return { ...result('delayed'), delayedBy: 'class' };

  if (lastTrade.status === 'loading' || serverClock.status === 'loading') return result('loading');
  if (lastTrade.status !== 'ready' || serverClock.status !== 'ready') return result('tick_unread');
  if (lastTradeMs === null) return result('no_data');
  const threshold = owner.data.delayedBoundarySeconds;
  if (threshold === null) return result('threshold_unset');
  return (ageSeconds ?? 0) > threshold ? { ...result('delayed'), delayedBy: 'age' } : result('live');
}
