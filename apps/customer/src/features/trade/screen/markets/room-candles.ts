import { useMemo } from 'react';
import { venueChartCandlesReadSchema, type VenueCandle, type VenueChartCandlesRead } from '@intafaced/contracts/trade-venue-door';
import type { Fetcher } from '../../../../data/poll';
import { combine, constantSource } from '../../../../data/source';
import { useDataEnv, useSource, type Loadable } from './deps';

export const SPANS = ['24h', '7d', '30d'] as const;
export type Span = (typeof SPANS)[number];

const READ: Record<Span, { interval: string; limit: number }> = {
  '24h': { interval: '1h', limit: 24 },
  '7d': { interval: '4h', limit: 42 },
  '30d': { interval: '1d', limit: 30 },
};

export function useMarketCandles(symbol: string | null, span: Span): Loadable<readonly VenueCandle[]> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      if (symbol === null) return constantSource<readonly VenueCandle[]>({ status: 'empty' });
      const fetcher: Fetcher<VenueChartCandlesRead> = (signal) =>
        env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...READ[span] }, signal });
      const read = env.poller.source(`markets-span:${span}:${symbol}`, fetcher, { intervalMs: 60_000 });
      return combine([read], ([snap]): Loadable<readonly VenueCandle[]> => {
        if (snap.status === 'ready')
          return snap.data.value.length < 2 ? { status: 'empty' } : { status: 'ready', data: snap.data.value, asOf: snap.asOf };
        return snap;
      });
    }, [env, symbol, span]),
  );
}
