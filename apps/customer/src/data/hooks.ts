import { useMemo, useSyncExternalStore } from 'react';
import { useSession } from '../features/session/session';
import { defaultPoller } from './poll';
import {
  candlesSource,
  marketsSource,
  moversSource,
  portfolioSource,
  sparklinesSource,
  tickersSource,
  tickerSource,
  type DataEnv,
  type IntervalOption,
} from './queries';
import { constantSource, type Source } from './source';
import type { Candle, Decimal, Loadable, MarketRow, Movers, PortfolioSummary, TickerRow, Timeframe } from './types';

const OFF_MARKETS = constantSource<MarketRow[]>({ status: 'empty' });
const OFF_TICKERS = constantSource<Record<string, TickerRow>>({ status: 'empty' });

export function useSource<T>(source: Source<T>): Loadable<T> {
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}

export function useDataEnv(): DataEnv {
  const { api, userId } = useSession();
  return useMemo(() => ({ poller: defaultPoller(), api, userId }), [api, userId]);
}

export function useMarkets(options: { includeClosed?: boolean; enabled?: boolean } = {}): Loadable<MarketRow[]> {
  const env = useDataEnv();
  const includeClosed = options.includeClosed ?? false;
  const enabled = options.enabled ?? true;
  return useSource(useMemo(() => (enabled ? marketsSource(env, { includeClosed }) : OFF_MARKETS), [env, includeClosed, enabled]));
}

export function useTickers(options: IntervalOption & { enabled?: boolean } = {}): Loadable<Record<string, TickerRow>> {
  const env = useDataEnv();
  const intervalMs = options.intervalMs;
  const enabled = options.enabled ?? true;
  return useSource(useMemo(() => (enabled ? tickersSource(env, { intervalMs }) : OFF_TICKERS), [env, intervalMs, enabled]));
}

export function useTicker(symbol: string, options: IntervalOption = {}): Loadable<TickerRow> {
  const env = useDataEnv();
  const intervalMs = options.intervalMs;
  return useSource(useMemo(() => tickerSource(env, symbol, { intervalMs }), [env, symbol, intervalMs]));
}

export function useCandles(symbol: string, timeframe: Timeframe, limit: number, options: IntervalOption = {}): Loadable<Candle[]> {
  const env = useDataEnv();
  const intervalMs = options.intervalMs;
  return useSource(
    useMemo(() => candlesSource(env, symbol, timeframe, limit, { intervalMs }), [env, symbol, timeframe, limit, intervalMs]),
  );
}

export function useSparklines(symbols: readonly string[]): Loadable<Record<string, Decimal[]>> {
  const env = useDataEnv();
  const key = [...new Set(symbols)].join(',');
  return useSource(useMemo(() => sparklinesSource(env, key ? key.split(',') : []), [env, key]));
}

export function useMovers(limit: number): Loadable<Movers> {
  const env = useDataEnv();
  return useSource(useMemo(() => moversSource(env, limit), [env, limit]));
}

export function usePortfolio(): Loadable<PortfolioSummary> {
  const env = useDataEnv();
  return useSource(useMemo(() => portfolioSource(env), [env]));
}
