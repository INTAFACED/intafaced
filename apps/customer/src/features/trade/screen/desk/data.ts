import { useCallback, useMemo } from 'react';
import { z } from 'zod';
import { balancesFetcher } from '../../../../data/fetchers';
import { useDataEnv, useSource } from '../../../../data/hooks';
import type { DataEnv } from '../../../../data/queries';
import { constantSource, type Source } from '../../../../data/source';
import type { Fetcher } from '../../../../data/poll';
import type { BalanceEntry } from '../../../../data/derive';
import type { Loadable } from '../../../../data/types';
import { useSession } from '../../../session';
import { useLiveBook } from '../../live-book';
import { createTradeApi, type Order, type QueuePosition, type TradeApi } from '../../trade-api';
import type { OrderBook, Trade } from '@intafaced/exchange-contract/schemas';
import { deskListingSchema, toDeskMarkets, type DeskMarket } from './market';
import { feeTokenFetcher, type FeeToken } from './fee-token';
import { feesSchema } from '@intafaced/contracts/customer-screens-trade-desk-data';

export const DESK_INTERVALS = {
  markets: 300_000,
  tape: 3_000,
  queue: 3_000,
  ticker: 5_000,
  panelTickers: 10_000,
  openOrders: 10_000,
  balances: 15_000,
  lists: 15_000,
  fillsSlow: 60_000,
  fillsFast: 15_000,
  fees: 300_000,
} as const;

const SIGNED_OUT: Loadable<never> = { status: 'refused', code: 'auth.required' };
const OFF: Loadable<never> = { status: 'empty' };

export function useDeskApi(): TradeApi {
  const { api } = useSession();
  return useMemo(() => createTradeApi(api), [api]);
}

export function useDeskMarkets(enabled = true): Loadable<DeskMarket[]> {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      enabled
        ? env.poller.source<DeskMarket[]>(
            'desk-markets',
            async (signal) => {
              const result = await env.api.rest('/markets', z.array(deskListingSchema), { query: { limit: 500 }, signal });
              return result.ok ? { ok: true, data: toDeskMarkets(result.data) } : result;
            },
            { intervalMs: DESK_INTERVALS.markets },
          )
        : constantSource<DeskMarket[]>(OFF),
    [env, enabled],
  );
  return useSource(source);
}

export function useBook(symbol: string): Loadable<OrderBook> {
  const live = useLiveBook(symbol);
  return useMemo(() => {
    if (live.status !== 'ready') return live;
    return {
      status: 'ready',
      asOf: live.asOf,
      data: {
        symbol: live.data.symbol,
        bids: live.data.bids,
        asks: live.data.asks,
        timestamp: live.data.timestamp,
        datetime: new Date(live.data.timestamp).toISOString(),
        nonce: live.data.sequence,
      },
    };
  }, [live]);
}

export function useTape(symbol: string, enabled: boolean): Loadable<Trade[]> {
  const env = useDataEnv();
  const api = useDeskApi();
  return useSource(
    useMemo(
      () =>
        enabled
          ? env.poller.source<Trade[]>(`desk-tape:${symbol}`, (signal) => api.tape(symbol, signal), { intervalMs: DESK_INTERVALS.tape })
          : constantSource<Trade[]>(OFF),
      [env, api, symbol, enabled],
    ),
  );
}

export function useQueuePosition(orderId: string): Loadable<QueuePosition> {
  const env = useDataEnv();
  const api = useDeskApi();
  return useSource(
    useMemo(
      () => privateSource<QueuePosition>(env, `desk-queue:${orderId}`, (signal) => api.queue(orderId, signal), DESK_INTERVALS.queue),
      [env, api, orderId],
    ),
  );
}

function privateSource<T>(env: DataEnv, key: string, fetcher: Fetcher<T>, intervalMs: number, enabled = true): Source<T> {
  if (!env.userId) return constantSource<T>(SIGNED_OUT);
  if (!enabled) return constantSource<T>(OFF);
  return env.poller.source<T>(`${key}:${env.userId}`, fetcher, { intervalMs });
}

export function useBalances(): Loadable<Record<string, BalanceEntry>> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        env.userId
          ? env.poller.source(`balance:${env.userId}`, balancesFetcher(env.api), { intervalMs: DESK_INTERVALS.balances })
          : constantSource<Record<string, BalanceEntry>>(SIGNED_OUT),
      [env],
    ),
  );
}

export function useOpenOrders(enabled = true): Loadable<Order[]> {
  const env = useDataEnv();
  const api = useDeskApi();
  return useSource(
    useMemo(
      () =>
        privateSource<Order[]>(
          env,
          'desk-open',
          (signal) => api.orders('open', undefined, 100, signal),
          DESK_INTERVALS.openOrders,
          enabled,
        ),
      [env, api, enabled],
    ),
  );
}

export function useClosedOrders(enabled: boolean): Loadable<Order[]> {
  const env = useDataEnv();
  const api = useDeskApi();
  return useSource(
    useMemo(
      () =>
        privateSource<Order[]>(env, 'desk-closed', (signal) => api.orders('closed', undefined, 100, signal), DESK_INTERVALS.lists, enabled),
      [env, api, enabled],
    ),
  );
}

export function useFills(fast: boolean, enabled = true): Loadable<Trade[]> {
  const env = useDataEnv();
  const api = useDeskApi();
  return useSource(
    useMemo(
      () =>
        privateSource<Trade[]>(
          env,
          'desk-fills',
          (signal) => api.fills(undefined, 100, signal),
          fast ? DESK_INTERVALS.fillsFast : DESK_INTERVALS.fillsSlow,
          enabled,
        ),
      [env, api, fast, enabled],
    ),
  );
}

export type MyFees = Record<string, { maker: string; taker: string }>;

export function useMyFees(): Loadable<MyFees> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        privateSource<MyFees>(
          env,
          'desk-fees',
          async (signal) => {
            const result = await env.api.rest('/account/fees', feesSchema, { signal });
            return result.ok
              ? {
                  ok: true,
                  data: Object.fromEntries(
                    Object.entries(result.data).map(([symbol, row]) => [symbol, { maker: row.maker, taker: row.taker }]),
                  ),
                }
              : result;
          },
          DESK_INTERVALS.fees,
        ),
      [env],
    ),
  );
}

export function useFeeToken(): Loadable<FeeToken> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        env.poller.source<FeeToken>(`desk-fee-token:${env.userId ?? 'signed-out'}`, feeTokenFetcher(env.api, Boolean(env.userId)), {
          intervalMs: DESK_INTERVALS.fees,
        }),
      [env],
    ),
  );
}

export const PAPER_ACCOUNT_KEY = 'paper-options-account';
export const PAPER_POSITIONS_KEY = 'paper-options-positions';

export function useRefreshPrivate(): () => void {
  const env = useDataEnv();
  return useCallback(() => {
    if (!env.userId) return;
    for (const key of ['desk-open', 'desk-closed', 'desk-fills', 'balance', PAPER_ACCOUNT_KEY, PAPER_POSITIONS_KEY])
      env.poller.refresh(`${key}:${env.userId}`);
  }, [env]);
}
