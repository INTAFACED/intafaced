import { useMemo, useState } from 'react';
import { z } from 'zod';
import { ohlcvSchema } from '@intafaced/exchange-contract/schemas';
import { venueChartCandlesReadSchema } from '@intafaced/contracts/trade-venue-door';
import { moveSince, openSpot, useMarketCatalogue, useVenueMarketStates, type TickerRow } from '../../../data';
import { useSession } from '../../session';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useTimeout, useWhenSet } from '../../../shared/outside';
import { isCandleTimeframe, timeframeChange, type CandleRow, type ScreenKind, type ScreenTimeframe } from './model';

export type Cell = { state: 'value'; ratio: string } | { state: 'no-history' } | { state: 'not-served' } | { state: 'loading' };
const candlesSchema = z.array(ohlcvSchema);
const CANDLE_REFRESH_MS = 60_000;

export function useTimeframeChanges(
  symbols: readonly string[],
  tf: ScreenTimeframe,
  tickers: Readonly<Record<string, TickerRow>> | undefined,
  source: 'own' | 'venue' = 'own',
) {
  const { api } = useSession();
  const key = symbols.join(',');
  const [candles, setCandles] = useState<Record<string, readonly CandleRow[] | 'not-served'>>({});
  const [revision, setRevision] = useState(0);
  const reading = isCandleTimeframe(tf) && key !== '';
  const candleRead = useResource(
    async (signal) => {
      if (!isCandleTimeframe(tf) || key === '')
        return { ok: true as const, data: [] as (readonly [string, readonly CandleRow[] | 'not-served'])[] };
      const pairs = await Promise.all(
        key.split(',').map(async (symbol) => {
          const answer = source === 'venue' ? await venueCandles(api, symbol, tf, signal) : await ownCandles(api, symbol, tf, signal);
          return [`${tf}:${symbol}`, answer] as const;
        }),
      );
      return { ok: true as const, data: pairs };
    },
    keyOf(api, key, tf, revision, source),
  );
  useWhenSet(candleRead.resource.status === 'ready' && reading ? candleRead.resource.data : null, (pairs) =>
    setCandles((before) => ({ ...before, ...Object.fromEntries(pairs) })),
  );
  useTimeout(() => setRevision((value) => value + 1), reading ? CANDLE_REFRESH_MS : null, keyOf(api, key, tf, revision, source));

  return (symbol: string, now?: string | null): Cell => {
    const ticker = tickers?.[symbol];
    const last = now ?? ticker?.last;
    if (!isCandleTimeframe(tf)) {
      const ratio = (now ? moveSince(ticker?.open24h, now)?.changePct : null) ?? ticker?.changePct24h;
      return ratio ? { state: 'value', ratio } : { state: 'no-history' };
    }
    const read = candles[`${tf}:${symbol}`];
    if (read === undefined) return { state: 'loading' };
    if (read === 'not-served') return { state: 'not-served' };
    const ratio = timeframeChange(read, last, tf, Date.now());
    return ratio === null ? { state: 'no-history' } : { state: 'value', ratio };
  };
}

type Api = ReturnType<typeof useSession>['api'];
type CandleTimeframe = Exclude<ScreenTimeframe, '24h'>;

async function ownCandles(
  api: Api,
  symbol: string,
  tf: CandleTimeframe,
  signal: AbortSignal,
): Promise<readonly CandleRow[] | 'not-served'> {
  const result = await api.rest(`/ohlcv/${encodeURIComponent(symbol)}`, candlesSchema, { query: { timeframe: tf, limit: 2 }, signal });
  return result.ok ? (result.data satisfies readonly CandleRow[]) : 'not-served';
}

async function venueCandles(
  api: Api,
  symbol: string,
  tf: CandleTimeframe,
  signal: AbortSignal,
): Promise<readonly CandleRow[] | 'not-served'> {
  const result = await api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, interval: tf, limit: 2 }, signal });
  if (!result.ok) return 'not-served';
  return result.data.value.map((c): CandleRow => [Date.parse(c.openAt), c.openPrice, c.highPrice, c.lowPrice, c.closePrice, c.baseVolume]);
}

export function useScreenMarkets(kind: ScreenKind) {
  const catalogue = useMarketCatalogue({ intervalMs: 5000 });
  const states = useVenueMarketStates();
  return useMemo(() => {
    if (kind === 'spot') return { ...openSpot(catalogue), funding: undefined, source: catalogue.source };
    const listed = states.status === 'ready' ? states.data.value.markets : [];
    return {
      markets: catalogue.perpetuals,
      tickers: catalogue.tickers,
      funding: Object.fromEntries(listed.map((m) => [m.symbol, m.funding1h ?? null])),
      source: 'venue' as const,
    };
  }, [kind, catalogue, states]);
}
