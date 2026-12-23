import { useMemo } from 'react';
import { venueChartCandlesReadSchema, type VenueCandle, type VenueChartCandlesRead } from '@intafaced/contracts/trade-venue-door';
import { compareDecimal } from './decimal';
import { useDataEnv, useSource } from './hooks';
import type { Fetcher } from './poll';
import type { DataEnv } from './queries';
import { combine, constantSource, newestAsOf, type Source } from './source';
import type { Decimal, Loadable, TickerRow } from './types';
import { candlesOf, dayLinesSource, keptDayLines } from './venue-day-lines';

export interface DayRange {
  high: Decimal | null;
  low: Decimal | null;
}

export interface VenueDay extends DayRange {
  closes: Decimal[];
  opensAt: string[];
  candles: readonly VenueCandle[];
}

const DAY = { interval: '1h', limit: 24 } as const;
const INTERVAL_MS = 60_000;

export function rangeOf(rows: readonly VenueCandle[]): DayRange {
  let high: Decimal | null = null;
  let low: Decimal | null = null;
  for (const row of rows) {
    if (high === null || compareDecimal(row.highPrice, high) === 1) high = row.highPrice;
    if (low === null || compareDecimal(row.lowPrice, low) === -1) low = row.lowPrice;
  }
  return { high, low };
}

/** The last day's high and low, from its hourly candles. */
export const dayRangeOf = (rows: readonly VenueCandle[]): DayRange => rangeOf(rows.slice(-DAY.limit));

/** External: Hyperliquid's price row names no high or low, so they come from the day's candles. What a row does name stays. */
export function withDayRange(ticker: TickerRow, day: DayRange | undefined): TickerRow {
  if (!day || (ticker.high24h != null && ticker.low24h != null)) return ticker;
  return { ...ticker, high24h: ticker.high24h ?? day.high, low24h: ticker.low24h ?? day.low };
}

export const withDayRanges = (tickers: Readonly<Record<string, TickerRow>>, days: Readonly<Record<string, DayRange>>) =>
  Object.fromEntries(Object.entries(tickers).map(([symbol, ticker]) => [symbol, withDayRange(ticker, days[symbol])]));

function dayOf(rows: readonly VenueCandle[]): VenueDay | null {
  if (rows.length === 0) return null;
  const { high, low } = rangeOf(rows);
  return { candles: rows, closes: rows.map((row) => row.closePrice), opensAt: rows.map((row) => row.openAt), high, low };
}

/** `alone`: how many of the markets may be asked for one by one where the service keeps no lines. */
export function venueDaysSource(env: DataEnv, symbols: readonly string[], alone = Infinity): Source<Record<string, VenueDay>> {
  const wanted = [...new Set(symbols)];
  if (wanted.length === 0) return constantSource<Record<string, VenueDay>>({ status: 'empty' });
  return dayLinesSource(
    env,
    wanted,
    () => eachVenueDay(env, wanted.slice(0, alone)),
    (candles) => dayOf(candles.slice(-DAY.limit)),
  );
}

function eachVenueDay(env: DataEnv, wanted: readonly string[]): Source<Record<string, VenueDay>> {
  const reads = wanted.map((symbol) => {
    const fetcher: Fetcher<VenueChartCandlesRead> = (signal) =>
      env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...DAY }, signal });
    return env.poller.source(`venue-day:${symbol}`, fetcher, { intervalMs: INTERVAL_MS });
  });
  return combine(reads, (snaps): Loadable<Record<string, VenueDay>> => {
    if (snaps.every((snap) => snap.status === 'loading')) return { status: 'loading' };
    const out: Record<string, VenueDay> = {};
    snaps.forEach((snap, i) => {
      const day = snap.status === 'ready' ? dayOf(snap.data.value) : null;
      if (day) out[wanted[i]!] = day;
    });
    return { status: 'ready', data: out, asOf: newestAsOf(snaps) };
  });
}

export function useVenueDays(symbols: readonly string[], alone?: number): Loadable<Record<string, VenueDay>> {
  const env = useDataEnv();
  const key = [...new Set(symbols)].join('\n');
  return useSource(useMemo(() => venueDaysSource(env, key ? key.split('\n') : [], alone), [env, key, alone]));
}

/** The last day of one market by the hour, out of the one read that holds them all. Null where the service keeps none: it asks for no market alone. */
export function useKeptDay(on: boolean, symbol: string | null): readonly VenueCandle[] | null {
  const env = useDataEnv();
  const read = useSource(useMemo(() => (on ? keptDayLines(env) : constantSource<never>({ status: 'empty' })), [env, on]));
  const line = read.status === 'ready' && symbol !== null ? read.data.lines?.[symbol] : undefined;
  return useMemo(() => (line ? candlesOf(line) : null), [line]);
}

const YEAR = { interval: '1d', limit: 365 } as const;

function venueYearSource(env: DataEnv, symbol: string): Source<VenueCandle[]> {
  const fetcher: Fetcher<VenueChartCandlesRead> = (signal) =>
    env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...YEAR }, signal });
  const read = env.poller.source(`venue-year:${symbol}`, fetcher, { intervalMs: INTERVAL_MS });
  return combine([read], ([snap]): Loadable<VenueCandle[]> => {
    if (snap.status !== 'ready') return snap as Loadable<never>;
    return snap.data.value.length === 0 ? { status: 'empty' } : { status: 'ready', data: snap.data.value, asOf: snap.asOf };
  });
}

export function useVenueYear(symbol: string): Loadable<VenueCandle[]> {
  const env = useDataEnv();
  return useSource(useMemo(() => venueYearSource(env, symbol), [env, symbol]));
}

/** What a pane's one chart reads: a day by five minutes shows the moves that an hourly close hides. */
export const VENUE_SPANS = {
  '1d': { interval: '5m', limit: 288 },
  '7d': { interval: '1h', limit: 168 },
  '30d': { interval: '4h', limit: 180 },
  '1y': { interval: '1d', limit: 365 },
} as const;
export type VenueSpan = keyof typeof VENUE_SPANS;

export function useVenueSpan(symbol: string | null, span: VenueSpan): Loadable<readonly VenueCandle[]> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      if (symbol === null) return constantSource<readonly VenueCandle[]>({ status: 'empty' });
      const fetcher: Fetcher<VenueChartCandlesRead> = (signal) =>
        env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...VENUE_SPANS[span] }, signal });
      const read = env.poller.source(`venue-span:${span}:${symbol}`, fetcher, { intervalMs: INTERVAL_MS });
      return combine([read], ([snap]): Loadable<readonly VenueCandle[]> => {
        if (snap.status !== 'ready') return snap;
        return snap.data.value.length < 2 ? { status: 'empty' } : { status: 'ready', data: snap.data.value, asOf: snap.asOf };
      });
    }, [env, symbol, span]),
  );
}
