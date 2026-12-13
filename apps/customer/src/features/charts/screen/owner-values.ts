import { useMemo } from 'react';
import { z } from 'zod';
import { useDataEnv, useSource } from '../../../data/hooks';
import { constantSource } from '../../../data/source';
import type { Loadable } from '../../../data/types';
import { chartOwnerValuesSchema } from '@intafaced/contracts/customer-screens-charts-owner-values';
export type ChartOwnerValues = z.infer<typeof chartOwnerValuesSchema>;

export const OWNER_VALUE_UNSET = 'trade.chart.owner_value_unset' as const;

const OWNER_VALUES_POLL_MS = 60_000;

const OFF_OWNER: Loadable<never> = { status: 'empty' };

export function useChartOwnerValues(symbol: string, enabled = true): Loadable<ChartOwnerValues> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        enabled
          ? env.poller.source<ChartOwnerValues>(
              `chart-owner-values:${symbol}`,
              (signal) =>
                env.api.rest('/charts/owner-values', chartOwnerValuesSchema, { query: { symbol }, signal }) as Promise<
                  { ok: true; data: ChartOwnerValues } | { ok: false; reason: string; code?: string; status?: number }
                >,
              { intervalMs: OWNER_VALUES_POLL_MS },
            )
          : constantSource<ChartOwnerValues>(OFF_OWNER),
      [env, symbol, enabled],
    ),
  );
}

export function useChartOwnerCounts(enabled = true): Loadable<ChartOwnerValues> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        enabled
          ? env.poller.source<ChartOwnerValues>(
              'chart-owner-values',
              (signal) =>
                env.api.rest('/charts/owner-values', chartOwnerValuesSchema, { signal }) as Promise<
                  { ok: true; data: ChartOwnerValues } | { ok: false; reason: string; code?: string; status?: number }
                >,
              { intervalMs: OWNER_VALUES_POLL_MS },
            )
          : constantSource<ChartOwnerValues>(OFF_OWNER),
      [env, enabled],
    ),
  );
}

export function ownerValue<K extends keyof ChartOwnerValues>(
  read: Loadable<ChartOwnerValues>,
  key: K,
): { ok: true; value: NonNullable<ChartOwnerValues[K]> } | { ok: false; why: 'loading' | 'unavailable' | 'unset' } {
  if (read.status === 'loading') return { ok: false, why: 'loading' };
  if (read.status !== 'ready') return { ok: false, why: 'unavailable' };
  const value = read.data[key];
  return value === null ? { ok: false, why: 'unset' } : { ok: true, value: value as NonNullable<ChartOwnerValues[K]> };
}
