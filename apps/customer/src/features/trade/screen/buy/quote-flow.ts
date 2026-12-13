import { useMemo } from 'react';
import { defaultPoller, refusalCopy, useDataEnv, usePortfolio, useSource, type Loadable, type RefusalContext } from '../../../../data';
import { createTradeApi } from '../../trade-api';
import type { ApiResult } from '../../../../shared/api';
import type { RefusalCopy } from '../../../../data/types';

export interface MarketLimits {
  minAmount: string | null;
  minCost: string | null;
}

export function useMarketLimits(): Loadable<Record<string, MarketLimits>> {
  const env = useDataEnv();
  const source = useMemo(() => {
    const api = createTradeApi(env.api);
    return defaultPoller().source<Record<string, MarketLimits>>(
      'trade-screens:limits',
      async (signal) => {
        const result = await api.markets(signal);
        if (!result.ok) return result;
        const table: Record<string, MarketLimits> = {};
        for (const market of result.data) table[market.symbol] = { minAmount: market.limits.amount.min, minCost: market.limits.cost.min };
        return { ok: true, data: table };
      },
      { intervalMs: 300_000 },
    );
  }, [env]);
  return useSource(source);
}

export function useAvailable(asset: string | null): { state: 'loading' | 'error' | 'ready'; value: string | null; retry?: () => void } {
  const portfolio = usePortfolio();
  if (portfolio.status === 'loading') return { state: 'loading', value: null };
  if (portfolio.status === 'error') return { state: 'error', value: null, retry: portfolio.retry };
  if (portfolio.status === 'refused') return { state: 'error', value: null };
  if (portfolio.status === 'empty') return { state: 'ready', value: '0' };
  const held = asset ? portfolio.data.holdings.find((row) => row.asset === asset) : undefined;
  return { state: 'ready', value: held ? held.available : '0' };
}

const LOCAL_CODES: Readonly<Record<string, string>> = {
  'trade.below_min_notional': 'bank.below_minimum',
};
export const readableCode = (code: string | null | undefined): string => (code ? (LOCAL_CODES[code] ?? code) : '');

export function plainRefusal(failure: Extract<ApiResult<unknown>, { ok: false }>, context: RefusalContext = {}): RefusalCopy {
  if (failure.code) return refusalCopy(readableCode(failure.code), context);
  if (failure.reason === 'unauthorized' || failure.status === 401) return refusalCopy('auth.required', context);
  if (failure.status === 429) return refusalCopy('edge.rate_limited', context);
  return refusalCopy('', context);
}

export function isNetworkFailure(failure: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return failure.reason === 'unreachable' || failure.reason === 'invalid_response' || failure.reason === 'aborted';
}
