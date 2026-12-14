import { useMemo } from 'react';
import { useDataEnv, useSource } from '../../../../data/hooks';
import type { DataEnv } from '../../../../data/queries';
import type { Fetcher } from '../../../../data/poll';
import { constantSource, type Source } from '../../../../data/source';
import type { Loadable } from '../../../../data/types';
import { useSession } from '../../../session';
import type { Position } from '@intafaced/exchange-contract/schemas';
import {
  createFuturesApi,
  isFuturesListing,
  type AdlDisclosure,
  type AdlEvent,
  type Collateral,
  type ConditionalOrder,
  type EntryProtection,
  type FundingRate,
  type FuturesApi,
  type FuturesListing,
  type FuturesOrder,
  type GatedList,
  type MarginCall,
  type MarginSummary,
  type OrderTypeCatalogue,
  type RiskStop,
  type RiskTiers,
  type TickerStrip,
} from './api';
import { isLive } from './model';

const FUTURES_INTERVALS = {
  markets: 300_000,
  strip: 5_000,
  positions: 5_000,
  funding: 60_000,
  marginCalls: 30_000,
  adl: 60_000,
  history: 30_000,
  orders: 5_000,
  conditional: 5_000,
  orderTypes: 300_000,
  access: 60_000,
  tiers: 60_000,
  collateral: 30_000,
  summary: 5_000,
} as const;

export const STALE_AFTER_MS = { strip: 15_000, positions: 15_000, funding: 120_000 } as const;

export const MARGIN_CALL_CAP = 20;

const SIGNED_OUT: Loadable<never> = { status: 'refused', code: 'auth.required' };
const OFF: Loadable<never> = { status: 'empty' };

export function useFuturesApi(): FuturesApi {
  const { api } = useSession();
  return useMemo(() => createFuturesApi(api), [api]);
}

function privateSource<T>(env: DataEnv, key: string, fetcher: Fetcher<T>, intervalMs: number, enabled = true): Source<T> {
  if (!env.userId) return constantSource<T>(SIGNED_OUT);
  if (!enabled) return constantSource<T>(OFF);
  return env.poller.source<T>(`${key}:${env.userId}`, fetcher, { intervalMs });
}

export function useFuturesMarkets(): Loadable<FuturesListing[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        env.poller.source<FuturesListing[]>(
          'futures-markets',
          async (signal) => {
            const result = await api.markets(signal);
            return result.ok ? { ok: true, data: result.data.filter(isFuturesListing) } : result;
          },
          { intervalMs: FUTURES_INTERVALS.markets },
        ),
      [env, api],
    ),
  );
}

export function useTickerStrip(symbol: string | null): Loadable<TickerStrip> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        symbol
          ? env.poller.source<TickerStrip>(`futures-strip:${symbol}`, (signal) => api.ticker(symbol, signal), {
              intervalMs: FUTURES_INTERVALS.strip,
            })
          : constantSource<TickerStrip>(OFF),
      [env, api, symbol],
    ),
  );
}

export function useFundingRate(symbol: string | null): Loadable<FundingRate> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        symbol
          ? env.poller.source<FundingRate>(`futures-funding:${symbol}`, (signal) => api.fundingRate(symbol, signal), {
              intervalMs: FUTURES_INTERVALS.funding,
            })
          : constantSource<FundingRate>(OFF),
      [env, api, symbol],
    ),
  );
}

export function useCollateral(enabled: boolean): Loadable<Collateral> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () => privateSource<Collateral>(env, 'futures-collateral', (signal) => api.collateral(signal), FUTURES_INTERVALS.collateral, enabled),
      [env, api, enabled],
    ),
  );
}

export function useMarginSummary(asset: string): Loadable<MarginSummary> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        privateSource<MarginSummary>(
          env,
          `futures-margin-summary:${asset}`,
          (signal) => api.marginSummary(asset, signal),
          FUTURES_INTERVALS.summary,
        ),
      [env, api, asset],
    ),
  );
}

export function useRiskTiers(symbol: string | null, enabled: boolean): Loadable<RiskTiers> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        symbol && enabled
          ? env.poller.source<RiskTiers>(`futures-tiers:${symbol}`, (signal) => api.tiers(symbol, signal), {
              intervalMs: FUTURES_INTERVALS.tiers,
            })
          : constantSource<RiskTiers>(OFF),
      [env, api, symbol, enabled],
    ),
  );
}

export function useOpenPositions(): Loadable<Position[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () => privateSource<Position[]>(env, 'futures-positions', (signal) => api.positions(signal), FUTURES_INTERVALS.positions),
      [env, api],
    ),
  );
}

export function useClosedPositions(enabled: boolean): Loadable<Position[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () => privateSource<Position[]>(env, 'futures-closed', (signal) => api.closed(signal), FUTURES_INTERVALS.history, enabled),
      [env, api, enabled],
    ),
  );
}

export function useAdlDisclosure(): Loadable<AdlDisclosure> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () => privateSource<AdlDisclosure>(env, 'futures-adl', (signal) => api.adlDisclosure(signal), FUTURES_INTERVALS.adl),
      [env, api],
    ),
  );
}

export function useAdlEvents(enabled: boolean): Loadable<AdlEvent[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () => privateSource<AdlEvent[]>(env, 'futures-adl-events', (signal) => api.adlEvents(signal), FUTURES_INTERVALS.adl, enabled),
      [env, api, enabled],
    ),
  );
}

export type MarginCalls = Record<string, MarginCall | null>;

export function useMarginCalls(positions: readonly Position[], enabled: boolean): Loadable<MarginCalls> {
  const env = useDataEnv();
  const api = useFuturesApi();
  const ids = positions
    .filter(isLive)
    .map((p) => p.id)
    .filter((id): id is string => id !== null)
    .slice(0, MARGIN_CALL_CAP);
  const key = ids.join(',');
  return useSource(
    useMemo(
      () =>
        privateSource<MarginCalls>(
          env,
          `futures-margin-calls:${key}`,
          async (signal) => {
            const out: MarginCalls = {};
            for (const id of key ? key.split(',') : []) {
              const result = await api.marginCall(id, signal);
              if (result.ok) out[id] = result.data;
              else if (result.code === 'trade.margin_call_not_found') out[id] = null;
              else return result;
            }
            return { ok: true, data: out };
          },
          FUTURES_INTERVALS.marginCalls,
          enabled,
        ),
      [env, api, key, enabled],
    ),
  );
}

export type RiskStops = Record<string, RiskStop>;

function riskStopIds(positions: readonly Position[]): string {
  return positions
    .filter(isLive)
    .map((p) => p.id)
    .filter((id): id is string => id !== null)
    .slice(0, MARGIN_CALL_CAP)
    .join(',');
}

export function useRefreshRiskStops(positions: readonly Position[]): () => void {
  const env = useDataEnv();
  const key = riskStopIds(positions);
  return useMemo(
    () => () => {
      if (env.userId) env.poller.refresh(`futures-risk-stops:${key}:${env.userId}`);
    },
    [env, key],
  );
}

export function useRiskStops(positions: readonly Position[], enabled: boolean): Loadable<RiskStops> {
  const env = useDataEnv();
  const api = useFuturesApi();
  const key = riskStopIds(positions);
  return useSource(
    useMemo(
      () =>
        privateSource<RiskStops>(
          env,
          `futures-risk-stops:${key}`,
          async (signal) => {
            const out: RiskStops = {};
            for (const id of key ? key.split(',') : []) {
              const result = await api.riskStop(id, signal);
              if (!result.ok) return result;
              out[id] = result.data;
            }
            return { ok: true, data: out };
          },
          FUTURES_INTERVALS.conditional,
          enabled,
        ),
      [env, api, key, enabled],
    ),
  );
}

export function useOrderTypes(): Loadable<OrderTypeCatalogue> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        env.poller.source<OrderTypeCatalogue>('futures-order-types', (signal) => api.orderTypes(signal), {
          intervalMs: FUTURES_INTERVALS.orderTypes,
        }),
      [env, api],
    ),
  );
}

export function useFuturesOrders(scope: 'open' | 'all', enabled: boolean): Loadable<FuturesOrder[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        privateSource<FuturesOrder[]>(
          env,
          `futures-orders-${scope}`,
          (signal) => api.orders(scope, signal),
          FUTURES_INTERVALS.orders,
          enabled,
        ),
      [env, api, scope, enabled],
    ),
  );
}

export function useEntryProtections(enabled: boolean): Loadable<EntryProtection[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        privateSource<EntryProtection[]>(
          env,
          'futures-entry-protection',
          (signal) => api.entryProtections(signal),
          FUTURES_INTERVALS.conditional,
          enabled,
        ),
      [env, api, enabled],
    ),
  );
}

export function useConditionalOrders(enabled: boolean): Loadable<ConditionalOrder[]> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(
      () =>
        privateSource<ConditionalOrder[]>(
          env,
          'futures-conditional',
          (signal) => api.conditionalOrders(signal),
          FUTURES_INTERVALS.conditional,
          enabled,
        ),
      [env, api, enabled],
    ),
  );
}

export function useGatedList(): Loadable<GatedList> {
  const env = useDataEnv();
  const api = useFuturesApi();
  return useSource(
    useMemo(() => privateSource<GatedList>(env, 'futures-gated', (signal) => api.gatedList(signal), FUTURES_INTERVALS.access), [env, api]),
  );
}

export function useFuturesRefresh(): () => void {
  const env = useDataEnv();
  return useMemo(
    () => () => {
      if (!env.userId) return;
      for (const key of [
        'futures-positions',
        'futures-closed',
        'futures-adl',
        'futures-adl-events',
        'futures-orders-open',
        'futures-orders-all',
        'futures-conditional',
        'futures-entry-protection',
        'futures-gated',
        'balance',
      ])
        env.poller.refresh(`${key}:${env.userId}`);
    },
    [env],
  );
}
