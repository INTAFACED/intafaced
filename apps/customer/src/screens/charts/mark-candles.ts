/**
 * The mark basis (J-charts-desk-01 #6): a perpetual's bars built from the mark price the venue published
 * (`GET /api/v1/venue/price-history?kind=mark`), one bar per interval: the bucket's first, highest, lowest and last
 * published mark, and a bucket with no new mark holds the one before it (the venue publishes a mark only when it moves).
 * A venue that publishes no mark history answers a refusal or `series: null`, and the chart says so; never a series of ours.
 */
import { useMemo } from 'react';
import { TIMEFRAME_MS } from '@intafaced/exchange-contract/schemas';
import { venuePriceHistoryReadSchema, type VenuePriceHistoryRead } from '@intafaced/contracts/trade-venue-door';
import type { OhlcvRow } from '../../data/derive';
import { useDataEnv, useSource } from '../../data/hooks';
import type { DataEnv } from '../../data/queries';
import { combine, constantSource, type Source } from '../../data/source';
import { dec } from '../../data/decimal';
import type { Candle, Loadable } from '../../data/types';
import { barsFromRows, CANDLE_POLL_MS, type ChartInterval } from '../trade/chart/candles';

/** The venue's mark samples as one row per interval bucket, oldest first; volume is not a mark's, so it is zero. */
export function markRows(series: VenuePriceHistoryRead['series'] & object, stepMs: number): OhlcvRow[] {
  const rows = new Map<number, OhlcvRow>();
  const sorted = [...series].sort((a, b) => Date.parse(a.sampledAt) - Date.parse(b.sampledAt));
  for (const sample of sorted) {
    const at = Date.parse(sample.sampledAt);
    if (!Number.isFinite(at)) continue;
    const t = Math.floor(at / stepMs) * stepMs;
    const row = rows.get(t);
    if (!row) rows.set(t, [t, sample.price, sample.price, sample.price, sample.price, '0']);
    else
      rows.set(t, [
        t,
        row[1],
        dec(sample.price)! > dec(row[2])! ? sample.price : row[2],
        dec(sample.price)! < dec(row[3])! ? sample.price : row[3],
        sample.price,
        '0',
      ]);
  }
  return [...rows.values()].sort((a, b) => a[0] - b[0]);
}

function markSource(env: DataEnv, symbol: string, interval: ChartInterval, limit: number): Source<Candle[]> {
  const raw = env.poller.source(
    `venue-mark-history:${symbol}`,
    (signal) =>
      // Every sample the venue keeps: the one before the window opens is the window's first price.
      env.api.rest('/venue/price-history', venuePriceHistoryReadSchema, {
        query: { symbol, kind: 'mark', since: new Date(0).toISOString() },
        signal,
      }),
    { intervalMs: CANDLE_POLL_MS },
  );
  return combine([raw], ([snap]): Loadable<Candle[]> => {
    if (snap.status !== 'ready') return snap as Loadable<never>;
    if (snap.data.series === null) return { status: 'empty' };
    const parsedAsOf = Date.parse(snap.data.asOf);
    const nowMs = Number.isFinite(parsedAsOf) ? parsedAsOf : (env.now ?? Date.now)();
    const candles = barsFromRows(markRows(snap.data.series, TIMEFRAME_MS[interval]), interval, nowMs, limit);
    return candles.length === 0 ? { status: 'empty' } : { status: 'ready', data: candles, asOf: snap.asOf };
  });
}

const OFF: Source<Candle[]> = constantSource<Candle[]>({ status: 'empty' });

/** The mark bars of `symbol` at `interval` while `on`; off, nothing is read. */
export function useMarkCandles(symbol: string, interval: ChartInterval, on: boolean, limit = 240): Loadable<Candle[]> {
  const env = useDataEnv();
  return useSource(useMemo(() => (on ? markSource(env, symbol, interval, limit) : OFF), [env, on, symbol, interval, limit]));
}
