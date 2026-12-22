import { useCallback, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { ohlcvSchema } from '@intafaced/exchange-contract/schemas';
import { venueChartCandlesReadSchema } from '@intafaced/contracts/trade-venue-door';
import { builtBars } from '../../../data/built-candles';
import { forwardFill, type OhlcvRow } from '../../../data/derive';
import { useDataEnv } from '../../../data/hooks';
import type { Candle } from '../../../data/types';
import { baseOf, intervalMs, isBuilt } from '../../../shared/chart-intervals';
import { venueRowsOf, type ChartInterval } from '../../trade';
import { useChartSource } from '../../trade';

export const HISTORY_DEPTH = 720;

export type HistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; bars: Candle[]; earliest: number | null; since: number }
  | { status: 'error'; code?: string };

export function deepSince(interval: ChartInterval, nowMs: number): number {
  const step = intervalMs(interval);
  return (Math.floor(nowMs / step) - (HISTORY_DEPTH - 1)) * step;
}

export function olderBars(rows: readonly OhlcvRow[], interval: ChartInterval, oldestLoadedMs: number): Candle[] {
  const step = intervalMs(interval);
  const before = rows.filter((row) => row[0] < oldestLoadedMs);
  if (before.length === 0) return [];
  if (isBuilt(interval)) return builtBars(before, interval, oldestLoadedMs - 1);
  if (interval === '1w') return before.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], filled: false }));
  return forwardFill(before, { stepMs: step, nowMs: oldestLoadedMs - step }).filter((c) => c.t < oldestLoadedMs);
}

export function withHistory(recent: readonly Candle[], older: readonly Candle[]): readonly Candle[] {
  if (older.length === 0 || recent.length === 0) return recent;
  const first = recent[0]!.t;
  const front = older.filter((c) => c.t < first);
  return front.length === 0 ? recent : [...front, ...recent];
}

export type DateTarget =
  | { kind: 'show'; index: number }
  | { kind: 'no-trades-until'; earliest: number }
  | { kind: 'beyond-depth'; oldestReachable: number }
  | { kind: 'future' };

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

const RANGE_POINT_CAP = 'trade.candles_range_point_cap';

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

export function useChartHistory(symbol: string, interval: ChartInterval, oldestLoadedMs: number | null) {
  const env = useDataEnv();
  const source = useChartSource();
  const isVenue = source.kind === 'venue';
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
              query: { symbol, interval: baseOf(interval), since: new Date(since).toISOString(), limit: HISTORY_DEPTH },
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
