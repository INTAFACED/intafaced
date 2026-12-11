import { useMemo, useState } from 'react';
import { z } from 'zod';
import { ohlcvSchema } from '@intafaced/exchange-contract/schemas';
import { venueChartCandlesReadSchema } from '@intafaced/contracts/trade-venue-door';
import { openSpot, useMarketCatalogue, useVenueMarketStates, type TickerRow } from '../../../data';
import { useSession } from '../../session';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useTimeout, useWhenSet } from '../../../shared/outside';
import { isCandleTimeframe, timeframeChange, type CandleRow, type ScreenKind, type ScreenTimeframe } from './model';

/**
 * The screener's reads (C-alerts-scan-07), for the one place that screens: the desk's Scanner panel. A change over 1 h,
 * 4 h or 1 d is read from the candles of the book the markets come from (our own book's candle route, or the venue's own
 * chart candles while its door is on); the 24 h change is the ticker's own.
 */

export type Cell = { state: 'value'; ratio: string } | { state: 'no-history' } | { state: 'not-served' } | { state: 'loading' };
const candlesSchema = z.array(ohlcvSchema);
/** How often a 1 h, 4 h or 1 d change is read again. */
const CANDLE_REFRESH_MS = 60_000;

/** The change over a candle timeframe for each symbol, read again every minute. 24 h needs no read: the ticker has it. */
export function useTimeframeChanges(
  symbols: readonly string[],
  tf: ScreenTimeframe,
  tickers: Readonly<Record<string, TickerRow>> | undefined,
  /** Whose candles: our own book's, or the venue's (its markets are not on our own book's candle route). */
  source: 'own' | 'venue' = 'own',
) {
  const { api } = useSession();
  const key = symbols.join(',');
  /** Reads by `<timeframe>:<symbol>`, so a refresh keeps the last read on screen until the next one lands. */
  const [candles, setCandles] = useState<Record<string, readonly CandleRow[] | 'not-served'>>({});
  const [revision, setRevision] = useState(0);
  const reading = isCandleTimeframe(tf) && key !== '';
  // One read of every symbol's candles; a new symbol list, timeframe, book or client is a new read.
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
  // Read again a minute after each read starts.
  useTimeout(() => setRevision((value) => value + 1), reading ? CANDLE_REFRESH_MS : null, keyOf(api, key, tf, revision, source));

  return (symbol: string): Cell => {
    const ticker = tickers?.[symbol];
    if (!isCandleTimeframe(tf)) return ticker?.changePct24h ? { state: 'value', ratio: ticker.changePct24h } : { state: 'no-history' };
    const read = candles[`${tf}:${symbol}`];
    if (read === undefined) return { state: 'loading' };
    if (read === 'not-served') return { state: 'not-served' };
    const ratio = timeframeChange(read, ticker?.last, tf, Date.now());
    return ratio === null ? { state: 'no-history' } : { state: 'value', ratio };
  };
}

type Api = ReturnType<typeof useSession>['api'];
type CandleTimeframe = Exclude<ScreenTimeframe, '24h'>;

/** Our own book's last two bars of `tf` on `symbol`, or `not-served` when the route answers none. */
async function ownCandles(
  api: Api,
  symbol: string,
  tf: CandleTimeframe,
  signal: AbortSignal,
): Promise<readonly CandleRow[] | 'not-served'> {
  const result = await api.rest(`/ohlcv/${encodeURIComponent(symbol)}`, candlesSchema, { query: { timeframe: tf, limit: 2 }, signal });
  return result.ok ? (result.data satisfies readonly CandleRow[]) : 'not-served';
}

/** The venue's own last two bars of `tf` on `symbol` (the public read the desk's chart makes), as candle rows. */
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

/**
 * The markets of one kind, their prices and, for perpetuals, their funding, from the one market catalogue: the spot markets
 * that take an order (the venue's while its door is on here, our own book's where it is off; intafaced issue 13383), or the
 * venue's own contracts.
 */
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
