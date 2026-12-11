import { useMemo } from 'react';
import { venueChartMarketsReadSchema, type VenueChartMarket, type VenueChartMarketsRead } from '@intafaced/contracts/trade-venue-door';
import { useDataEnv, useSource } from '../../../data/hooks';
import type { Candle, Loadable } from '../../../data/types';
import type { DeskMarket } from '../../trade';
import type { ChartSource } from '../../trade';
import { TEST_EVIDENCE_PREFIX, type BookHaltView, type LifecycleView } from './data-status';

const VENUE_MARKETS_POLL_MS = 60_000;

type VenueChartMode = Extract<ChartSource, { kind: 'venue' }> & {
  readonly deskMarkets: DeskMarket[];
};

export type VenueMarketsRead =
  | { readonly status: 'loading' }
  | { readonly status: 'off' }
  | { readonly status: 'error'; readonly retry: () => void }
  | { readonly status: 'ready'; readonly data: VenueChartMode };

type ProbeResult = { readonly kind: 'off' } | { readonly kind: 'venue'; readonly read: VenueChartMarketsRead };

function venueLifecycleState(market: VenueChartMarket | undefined): string | null {
  if (!market) return null;
  if (market.listing?.delisted || market.status === 'delisted') return 'DELISTED';
  if (market.status === 'halted' || market.listing?.routing === 'stop') return 'HALTED';
  if (market.status === 'cancel_only') return 'CANCEL_ONLY';
  if (market.listing?.routing === 'close_only') return 'REDUCE_ONLY';
  return 'OPEN';
}

function toVenueDeskMarket(market: VenueChartMarket): DeskMarket {
  const state = venueLifecycleState(market);
  return {
    symbol: market.symbol,
    base: market.baseAsset,
    quote: market.quoteAsset,
    tickSize: market.tickSize,
    lotSize: market.lotSize,
    minAmount: null,
    minCost: market.minOrderNotional ?? null,
    open: state === 'OPEN',
    state,
  };
}

export function useVenueChartMarkets(): VenueMarketsRead {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      env.poller.source<ProbeResult>(
        'venue-chart-markets',
        async (signal) => {
          const result = await env.api.rest('/venue/chart-markets', venueChartMarketsReadSchema, { signal });
          if (!result.ok) {
            if (result.code === 'trade.user_venue_off') return { ok: true, data: { kind: 'off' } };
            return result;
          }
          return { ok: true, data: { kind: 'venue', read: result.data } };
        },
        { intervalMs: VENUE_MARKETS_POLL_MS },
      ),
    [env],
  );
  const snap = useSource(source);
  return useMemo<VenueMarketsRead>(() => {
    if (snap.status === 'loading') return { status: 'loading' };
    if (snap.status !== 'ready')
      return { status: 'error', retry: snap.status === 'error' ? snap.retry : () => env.poller.refresh('venue-chart-markets') };
    if (snap.data.kind === 'off') return { status: 'off' };
    const { read } = snap.data;
    const parsedAsOf = Date.parse(read.asOf);
    return {
      status: 'ready',
      data: {
        kind: 'venue',
        venueId: read.venueId,
        venueName: read.venueName,
        test: read.test,
        intervals: read.intervals,
        asOf: Number.isFinite(parsedAsOf) ? parsedAsOf : snap.asOf,
        markets: read.value,
        deskMarkets: read.value.map(toVenueDeskMarket),
      },
    };
  }, [snap, env]);
}

/** When the newest print on the market's tape traded, or null with no tape read yet. */
export function newestPrintMs(prints: readonly { readonly tradedAt: string }[] | null | undefined): number | null {
  let newest: number | null = null;
  for (const print of prints ?? []) {
    const at = Date.parse(print.tradedAt);
    if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

export function venueStatusInputs(
  venue: Extract<ChartSource, { kind: 'venue' }>,
  symbol: string,
  candles: Loadable<Candle[]>,
  nowMs: number,
  newestPrintMs: number | null = null,
): {
  lifecycle: Loadable<LifecycleView>;
  bookHalt: Loadable<BookHaltView>;
  lastTrade: Loadable<number | null>;
  feedStoppedAtMs: number | null;
} {
  const market = venue.markets.find((m) => m.symbol === symbol);
  const state = venueLifecycleState(market) ?? 'OPEN';
  const stoppedAt = market?.feed?.state === 'stale' ? Date.parse(market.feed.lastUpdateAt) : Number.NaN;
  const freshAsOf = candles.status === 'ready' ? candles.asOf : nowMs;
  const lifecycle: Loadable<LifecycleView> = {
    status: 'ready',
    data: {
      state,
      // The venue names no time a halt or other stop began, so the state is told as of the venue's read of it.
      effectiveAt: state !== 'OPEN' && venue.asOf > 0 ? venue.asOf : null,
      evidenceRefs: venue.test ? [`${TEST_EVIDENCE_PREFIX}venue:${venue.venueId}`] : [],
    },
    asOf: freshAsOf,
  };
  const bookHalt: Loadable<BookHaltView> = {
    status: 'ready',
    data: {
      halted: state === 'HALTED',
      venueHalted: false,
      haltedSinceMs: null,
      venueHaltedSinceMs: null,
    },
    asOf: freshAsOf,
  };
  let lastTrade: Loadable<number | null>;
  if (candles.status === 'ready') {
    let newest: number | null = null;
    for (let i = candles.data.length - 1; i >= 0; i -= 1) {
      if (!candles.data[i]!.filled) {
        newest = candles.data[i]!.t;
        break;
      }
    }
    if (newestPrintMs !== null && (newest === null || newestPrintMs > newest)) newest = newestPrintMs;
    lastTrade = { status: 'ready', data: newest, asOf: candles.asOf };
  } else if (candles.status === 'empty') {
    lastTrade = { status: 'ready', data: newestPrintMs, asOf: nowMs };
  } else {
    lastTrade = candles as Loadable<never>;
  }
  return { lifecycle, bookHalt, lastTrade, feedStoppedAtMs: Number.isFinite(stoppedAt) ? stoppedAt : null };
}
