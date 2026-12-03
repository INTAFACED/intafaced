import { useMemo } from 'react';
import { venueChartCandlesReadSchema, type VenueCandle, type VenueChartCandlesRead } from '@intafaced/contracts/trade-venue-door';
import { compareDecimal } from './decimal';
import { useDataEnv, useSource } from './hooks';
import type { Fetcher } from './poll';
import type { DataEnv } from './queries';
import { combine, constantSource, newestAsOf, type Source } from './source';
import type { Decimal, Loadable } from './types';

/** A market's last day as the venue drew it: its hourly closes, oldest first, and the day's highest and lowest price. */
export interface VenueDay {
  closes: Decimal[];
  high: Decimal | null;
  low: Decimal | null;
}

/** A day's hourly candles, the same public read the desk's chart makes (`GET /api/v1/venue/chart-candles`). */
const DAY = { interval: '1h', limit: 24 } as const;
/** Hourly candles change slowly: read again each minute, as the desk's chart does. */
const INTERVAL_MS = 60_000;

function dayOf(read: VenueChartCandlesRead): VenueDay | null {
  const rows = read.value;
  if (rows.length === 0) return null;
  let high: Decimal | null = null;
  let low: Decimal | null = null;
  for (const row of rows) {
    if (high === null || compareDecimal(row.highPrice, high) === 1) high = row.highPrice;
    if (low === null || compareDecimal(row.lowPrice, low) === -1) low = row.lowPrice;
  }
  return { closes: rows.map((row) => row.closePrice), high, low };
}

/**
 * Each venue market's last day from the venue's own hourly candles (a perpetual's, which our own engine does not list):
 * the line Markets draws and its 24h high and low. A market the venue has no candles for is left out, never drawn flat.
 */
export function venueDaysSource(env: DataEnv, symbols: readonly string[]): Source<Record<string, VenueDay>> {
  const wanted = [...new Set(symbols)];
  if (wanted.length === 0) return constantSource<Record<string, VenueDay>>({ status: 'empty' });
  const reads = wanted.map((symbol) => {
    const fetcher: Fetcher<VenueChartCandlesRead> = (signal) =>
      env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...DAY }, signal });
    return env.poller.source(`venue-day:${symbol}`, fetcher, { intervalMs: INTERVAL_MS });
  });
  return combine(reads, (snaps): Loadable<Record<string, VenueDay>> => {
    if (snaps.every((snap) => snap.status === 'loading')) return { status: 'loading' };
    const out: Record<string, VenueDay> = {};
    snaps.forEach((snap, i) => {
      const day = snap.status === 'ready' ? dayOf(snap.data) : null;
      if (day) out[wanted[i]!] = day;
    });
    return { status: 'ready', data: out, asOf: newestAsOf(snaps) };
  });
}

export function useVenueDays(symbols: readonly string[]): Loadable<Record<string, VenueDay>> {
  const env = useDataEnv();
  const key = [...new Set(symbols)].join('\n');
  return useSource(useMemo(() => venueDaysSource(env, key ? key.split('\n') : []), [env, key]));
}

/** A market's last year: the venue's own daily candles, oldest first, today's still open at the end. */
const YEAR = { interval: '1d', limit: 365 } as const;

export function venueYearSource(env: DataEnv, symbol: string): Source<VenueCandle[]> {
  const fetcher: Fetcher<VenueChartCandlesRead> = (signal) =>
    env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...YEAR }, signal });
  const read = env.poller.source(`venue-year:${symbol}`, fetcher, { intervalMs: INTERVAL_MS });
  return combine([read], ([snap]): Loadable<VenueCandle[]> => {
    if (snap.status !== 'ready') return snap as Loadable<never>;
    return snap.data.value.length === 0 ? { status: 'empty' } : { status: 'ready', data: snap.data.value, asOf: snap.asOf };
  });
}

/** A venue market's daily candles over the last year, or as far back as the venue lists it. */
export function useVenueYear(symbol: string): Loadable<VenueCandle[]> {
  const env = useDataEnv();
  return useSource(useMemo(() => venueYearSource(env, symbol), [env, symbol]));
}
