import { useMemo } from 'react';
import { marketHaltSchema, marketLifecycleSchema, tradeTapeTimesSchema } from '@intafaced/contracts/trade-desk-reads';
import type { z } from 'zod';
import { useDataEnv, useSource } from '../../../data/hooks';
import { constantSource } from '../../../data/source';
import type { Loadable } from '../../../data/types';
import { readServerClock } from '../../../shared/server-clock';
import { STATE_POLL_MS, type BookHaltView, type LifecycleView } from './data-status';

const OFF: Loadable<never> = { status: 'empty' };

const CLOCK_POLL_MS = 60_000;

const msOf = (iso: unknown): number | null => {
  const ms = typeof iso === 'string' && iso !== '' ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

type Raw<T> = { ok: true; data: T } | { ok: false; reason: string; code?: string; status?: number };

export function useMarketLifecycle(symbol: string, enabled = true): Loadable<LifecycleView> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        enabled
          ? env.poller.source<LifecycleView>(
              `chart-lifecycle:${symbol}`,
              async (signal) => {
                const res = (await env.api.rest(`/market-lifecycle/${encodeURIComponent(symbol)}`, marketLifecycleSchema, {
                  signal,
                })) as Raw<z.infer<typeof marketLifecycleSchema>>;
                if (!res.ok) return res;
                return {
                  ok: true,
                  data: {
                    state: res.data.state,
                    effectiveAt: msOf(res.data.effectiveAt),
                    evidenceRefs: res.data.evidenceRefs ?? [],
                  },
                };
              },
              { intervalMs: STATE_POLL_MS },
            )
          : constantSource<LifecycleView>(OFF),
      [env, symbol, enabled],
    ),
  );
}

export function useBookHalt(symbol: string, enabled = true): Loadable<BookHaltView> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        enabled
          ? env.poller.source<BookHaltView>(
              `chart-book-halt:${symbol}`,
              async (signal) => {
                const res = (await env.api.rest(`/market-halt/${encodeURIComponent(symbol)}`, marketHaltSchema, { signal })) as Raw<
                  z.infer<typeof marketHaltSchema>
                >;
                if (!res.ok) return res;
                return {
                  ok: true,
                  data: {
                    halted: res.data.halted,
                    venueHalted: res.data.venueHalted,
                    haltedSinceMs: msOf(res.data.haltedSince),
                    venueHaltedSinceMs: msOf(res.data.venueHaltedSince),
                  },
                };
              },
              { intervalMs: STATE_POLL_MS },
            )
          : constantSource<BookHaltView>(OFF),
      [env, symbol, enabled],
    ),
  );
}

export function useServerClock(): Loadable<number> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        env.poller.source<number>(
          'chart-server-clock',
          async (signal) => {
            const res = await readServerClock(env.api, { signal });
            return res.ok ? { ok: true, data: res.data.offsetMs } : res;
          },
          { intervalMs: CLOCK_POLL_MS },
        ),
      [env],
    ),
  );
}

export function useLastTrade(symbol: string, enabled = true): Loadable<number | null> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        enabled
          ? env.poller.source<number | null>(
              `chart-last-trade:${symbol}`,
              async (signal) => {
                const res = (await env.api.rest(`/trades/${encodeURIComponent(symbol)}`, tradeTapeTimesSchema, {
                  query: { limit: 1 },
                  signal,
                })) as Raw<z.infer<typeof tradeTapeTimesSchema>>;
                if (!res.ok) return res;
                const newest = res.data.reduce<number | null>(
                  (best, print) => (best === null || print.timestamp > best ? print.timestamp : best),
                  null,
                );
                return { ok: true, data: newest };
              },
              { intervalMs: STATE_POLL_MS },
            )
          : constantSource<number | null>(OFF),
      [env, symbol, enabled],
    ),
  );
}

const lastTradeSeen = new Map<string, number>();

export function rememberLastTrade(symbol: string, read: Loadable<number | null>): number | null {
  if (read.status === 'ready' && read.data !== null) {
    const known = lastTradeSeen.get(symbol);
    if (known === undefined || read.data > known) lastTradeSeen.set(symbol, read.data);
  }
  return lastTradeSeen.get(symbol) ?? null;
}
