/**
 * Older bars for the workbench chart, and "go to date".
 *
 * `/api/v1/ohlcv/:symbol?timeframe&since&limit` returns the NEWEST `limit` buckets at or after `since` (svc-trade
 * spot/candles.ts: `ORDER BY bucket_ms DESC LIMIT`), at most 720 (`OHLC_RECENT_ROW_CAP`; a selection from `since` to now
 * wider than `limit` is refused), and has no end bound. So the deepest history a chart can page to is the last 720
 * buckets of an interval: one read with `since` = 719 buckets before now and limit 720.
 * That depth is stated to the person; going further back needs an end bound on the service (not built), and a date
 * past it is refused in words, never filled with invented bars.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { ohlcvSchema, TIMEFRAME_MS } from '@intafaced/exchange-contract/schemas';
import { venueChartCandlesReadSchema } from '@intafaced/contracts/trade-venue-door';
import { forwardFill, type OhlcvRow } from '../../data/derive';
import { useDataEnv } from '../../data/hooks';
import type { Candle } from '../../data/types';
import { venueRowsOf, type ChartInterval } from '../trade/chart/candles';
import { useChartSource } from '../trade/chart/chart-source';

/** The service's published cap on one candle read (svc-trade `OHLC_RECENT_ROW_CAP`). */
export const HISTORY_DEPTH = 720;

export type HistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  /**
   * `earliest` is the first bar the service holds inside the deepest window (null: none). Buckets without trades are
   * absent from the read, so nothing here says whether the market traded before the window: only that it did not
   * between `since` and `earliest`.
   */
  | { status: 'loaded'; bars: Candle[]; earliest: number | null; since: number }
  | { status: 'error'; code?: string };

/** `since` for the deepest window of an interval: the bucket 719 steps before the current one. */
export function deepSince(interval: ChartInterval, nowMs: number): number {
  const step = TIMEFRAME_MS[interval];
  return (Math.floor(nowMs / step) - (HISTORY_DEPTH - 1)) * step;
}

/**
 * Bars older than the loaded window, forward-filled the same way the polled bars are (a quiet bucket repeats the last
 * close, flagged `filled`). Nothing before the first bar the service returned is drawn.
 */
export function olderBars(rows: readonly OhlcvRow[], interval: ChartInterval, oldestLoadedMs: number): Candle[] {
  const step = TIMEFRAME_MS[interval];
  const before = rows.filter((row) => row[0] < oldestLoadedMs);
  if (before.length === 0) return [];
  if (interval === '1w') return before.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], filled: false }));
  return forwardFill(before, { stepMs: step, nowMs: oldestLoadedMs - step }).filter((c) => c.t < oldestLoadedMs);
}

/** The loaded bars with the older ones in front, never two bars for one time. */
export function withHistory(recent: readonly Candle[], older: readonly Candle[]): readonly Candle[] {
  if (older.length === 0 || recent.length === 0) return recent;
  const first = recent[0]!.t;
  const front = older.filter((c) => c.t < first);
  return front.length === 0 ? recent : [...front, ...recent];
}

export type DateTarget =
  | { kind: 'show'; index: number }
  /** Inside the window but before its first trade: nothing traded between the date and `earliest`. */
  | { kind: 'no-trades-until'; earliest: number }
  /** Older than the deepest window the service serves for this interval. */
  | { kind: 'beyond-depth'; oldestReachable: number }
  | { kind: 'future' };

/** Where a date lands in the bars on the chart. `bars` are oldest first; `oldestReachable` is the deepest window's start. */
export function locateDate(bars: readonly Candle[], targetMs: number, oldestReachable: number, nowMs: number): DateTarget {
  if (targetMs > nowMs) return { kind: 'future' };
  if (targetMs < oldestReachable) return { kind: 'beyond-depth', oldestReachable };
  const first = bars[0];
  if (!first) return { kind: 'beyond-depth', oldestReachable };
  if (targetMs < first.t) return { kind: 'no-trades-until', earliest: first.t };
  let index = bars.length - 1;
  for (let i = 0; i < bars.length; i += 1) {
    if (bars[i]!.t > targetMs) {
      index = Math.max(0, i - 1);
      break;
    }
  }
  return { kind: 'show', index };
}

type DeepRead = { ok: true; data: OhlcvRow[] } | { ok: false; code?: string };

/** The service's refusal of a window wider than the read's limit (svc-trade `TRADE_CANDLES_RANGE_POINT_CAP`). */
const RANGE_POINT_CAP = 'trade.candles_range_point_cap';

/**
 * The deepest window's read. `since` is picked on this clock and the service counts to its own; when a bucket boundary
 * passes between the two, the window holds 721 buckets and is refused. The read is asked once more from the new
 * bucket, only when the bucket did change: any other refusal, or the same one twice, is the answer.
 */
export async function readDeepWindow(
  interval: ChartInterval,
  now: () => number,
  read: (since: number) => Promise<DeepRead>,
): Promise<{ result: DeepRead; since: number }> {
  const since = deepSince(interval, now());
  const result = await read(since);
  if (result.ok || result.code !== RANGE_POINT_CAP) return { result, since };
  const next = deepSince(interval, now());
  if (next === since) return { result, since };
  return { result: await read(next), since: next };
}

const IDLE: HistoryState = { status: 'idle' };

/** One deep read per market and interval, on demand (scrolling to the oldest bar, or a date before it). */
export function useChartHistory(symbol: string, interval: ChartInterval, oldestLoadedMs: number | null) {
  const env = useDataEnv();
  const source = useChartSource();
  const isVenue = source.kind === 'venue';
  // The market and interval the reads are for, and how often they changed: a read started for an earlier one is dropped
  // when it returns, and what it asked and showed is not kept.
  const key = JSON.stringify([symbol, interval, isVenue]);
  const [readsFor, setReadsFor] = useState({ key, generation: 0 });
  const generation = readsFor.key === key ? readsFor.generation : readsFor.generation + 1;
  if (readsFor.key !== key) setReadsFor({ key, generation });
  const latest = useRef(generation);
  latest.current = generation;
  const [held, setHeld] = useState<{ generation: number; state: HistoryState }>({ generation, state: IDLE });
  const state = held.generation === generation ? held.state : IDLE;
  const asked = useRef<{ generation: number; run: Promise<HistoryState> } | null>(null);
  const oldest = useRef(oldestLoadedMs);
  oldest.current = oldestLoadedMs;

  const load = useCallback((): Promise<HistoryState> => {
    if (asked.current?.generation === generation) return asked.current.run;
    const mine = generation;
    const now = env.now ?? Date.now;
    setHeld({ generation: mine, state: { status: 'loading' } });
    const read = (since: number): Promise<DeepRead> =>
      isVenue
        ? env.api
            .rest('/venue/chart-candles', venueChartCandlesReadSchema, {
              query: { symbol, interval, since: new Date(since).toISOString(), limit: HISTORY_DEPTH },
            })
            .then((result) => (result.ok ? { ok: true as const, data: venueRowsOf(result.data.value) } : result))
        : (env.api.rest(`/ohlcv/${encodeURIComponent(symbol)}`, z.array(ohlcvSchema), {
            query: { timeframe: interval, since, limit: HISTORY_DEPTH },
          }) as Promise<DeepRead>);
    const fetched = readDeepWindow(interval, now, read);
    const run = fetched
      .then(({ result, since }): HistoryState => {
        if (!result.ok) return { status: 'error', code: result.code };
        const rows = [...result.data].sort((a, b) => a[0] - b[0]);
        return { status: 'loaded', bars: olderBars(rows, interval, oldest.current ?? now()), earliest: rows[0]?.[0] ?? null, since };
      })
      .catch((): HistoryState => ({ status: 'error' }))
      .then((next) => {
        if (latest.current !== mine) return next;
        // A failed read is not kept, so scrolling back (or the next date) asks again.
        if (next.status === 'error') asked.current = null;
        setHeld({ generation: mine, state: next });
        return next;
      });
    asked.current = { generation: mine, run };
    return run;
  }, [env, isVenue, symbol, interval, generation]);

  const oldestReachable = useMemo(() => deepSince(interval, (env.now ?? Date.now)()), [env, interval]);
  return { state, load, oldestReachable };
}
