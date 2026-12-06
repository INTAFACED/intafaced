import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { ohlcvSchema } from '@intafaced/exchange-contract/schemas';
import { openSpot, pickSource, useMarkets, useTickers, useVenueMarketStates, useVenueTickers, type TickerRow } from '../../../data';
import { useSession } from '../../session';
import { isCandleTimeframe, timeframeChange, type CandleRow, type ScreenKind, type ScreenTimeframe } from './model';

/**
 * The screener's reads (C-alerts-scan-07), one copy for every place that screens: the desk's Scanner panel and the
 * screener room. A change over 1 h, 4 h or 1 d is read from the candle route; the 24 h change is the ticker's own.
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
) {
  const { api } = useSession();
  const key = symbols.join(',');
  /** Reads by `<timeframe>:<symbol>`, so a refresh keeps the last read on screen until the next one lands. */
  const [candles, setCandles] = useState<Record<string, readonly CandleRow[] | 'not-served'>>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!isCandleTimeframe(tf) || key === '') return;
    const controller = new AbortController();
    void Promise.all(
      key.split(',').map(async (symbol) => {
        const result = await api.rest(`/ohlcv/${encodeURIComponent(symbol)}`, candlesSchema, {
          query: { timeframe: tf, limit: 2 },
          signal: controller.signal,
        });
        return [`${tf}:${symbol}`, result.ok ? (result.data satisfies readonly CandleRow[]) : ('not-served' as const)] as const;
      }),
    ).then((pairs) => {
      if (!controller.signal.aborted) setCandles((before) => ({ ...before, ...Object.fromEntries(pairs) }));
    });
    const timer = setTimeout(() => setRevision((value) => value + 1), CANDLE_REFRESH_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, key, tf, revision]);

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

/**
 * The markets of one kind, their prices and, for perpetuals, their funding, from the one market catalogue: the spot markets
 * that take an order (the venue's while its door is on here, our own book's where it is off; intafaced issue 13383), or the
 * venue's own contracts.
 */
export function useScreenMarkets(kind: ScreenKind) {
  const own = useMarkets();
  const ownTickers = useTickers({ intervalMs: 5000 });
  const states = useVenueMarketStates();
  const prices = useVenueTickers();
  return useMemo(() => {
    const catalogue = pickSource(states, own, ownTickers, prices);
    if (kind === 'spot') return { ...openSpot(catalogue), funding: undefined };
    const listed = states.status === 'ready' ? states.data.value.markets : [];
    return {
      markets: catalogue.perpetuals,
      tickers: catalogue.tickers,
      funding: Object.fromEntries(listed.map((m) => [m.symbol, m.funding1h ?? null])),
    };
  }, [kind, states, own, ownTickers, prices]);
}
