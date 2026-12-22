import { useMemo, useSyncExternalStore } from 'react';
import { useSession } from '../features/session/session';
import { defaultPoller } from './poll';
import {
  marketsSource,
  portfolioSource,
  sparklinesSource,
  tickersSource,
  tickerSource,
  type DataEnv,
  type IntervalOption,
} from './queries';
import type { Source } from './source';
import type { Decimal, Loadable, MarketRow, PortfolioSummary, TickerRow } from './types';

export function useSource<T>(source: Source<T>): Loadable<T> {
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}

export function useDataEnv(): DataEnv {
  const { api, userId } = useSession();
  return useMemo(() => ({ poller: defaultPoller(), api, userId }), [api, userId]);
}

export function useMarkets(options: { includeClosed?: boolean } = {}): Loadable<MarketRow[]> {
  const env = useDataEnv();
  const includeClosed = options.includeClosed ?? false;
  return useSource(useMemo(() => marketsSource(env, { includeClosed }), [env, includeClosed]));
}

export function useTickers(options: IntervalOption = {}): Loadable<Record<string, TickerRow>> {
  const env = useDataEnv();
  const intervalMs = options.intervalMs;
  return useSource(useMemo(() => tickersSource(env, { intervalMs }), [env, intervalMs]));
}

export function useTicker(symbol: string, options: IntervalOption = {}): Loadable<TickerRow> {
  const env = useDataEnv();
  const intervalMs = options.intervalMs;
  return useSource(useMemo(() => tickerSource(env, symbol, { intervalMs }), [env, symbol, intervalMs]));
}

export function useSparklines(symbols: readonly string[]): Loadable<Record<string, Decimal[]>> {
  const env = useDataEnv();
  const key = [...new Set(symbols)].join(',');
  return useSource(useMemo(() => sparklinesSource(env, key ? key.split(',') : []), [env, key]));
}

export function usePortfolio(): Loadable<PortfolioSummary> {
  const env = useDataEnv();
  return useSource(useMemo(() => portfolioSource(env), [env]));
}
