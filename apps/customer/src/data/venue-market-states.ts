import { useMemo } from 'react';
import {
  venueMarketStatesSchema,
  venueTickersReadSchema,
  type VenueMarketState,
  type VenueMarketStates,
  type VenueTickerRow,
  type VenueTickersRead,
} from '@intafaced/contracts/trade-venue-door';
import { maintenanceOf, type MaintenanceWindowSoon } from '../shared/market-maintenance';
import { useDataEnv, useSource } from './hooks';
import type { Fetcher } from './poll';
import type { ListingState, Loadable, MarketRow, TickerRow } from './types';

export type { VenueMarketState, VenueMarketStates, VenueTickersRead };

export const VENUE_DOOR_OFF = 'trade.user_venue_off';

const INTERVAL_MS = 30_000;

export function useVenueMarketStates(): Loadable<VenueMarketStates> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      const fetcher: Fetcher<VenueMarketStates> = (signal) => env.api.rest('/venue/market-states', venueMarketStatesSchema, { signal });
      return env.poller.source('venue-market-states', fetcher, { intervalMs: INTERVAL_MS });
    }, [env]),
  );
}

export function useVenueTickers(): Loadable<VenueTickersRead> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      const fetcher: Fetcher<VenueTickersRead> = (signal) => env.api.rest('/venue/tickers', venueTickersReadSchema, { signal });
      return env.poller.source('venue-tickers', fetcher, { intervalMs: INTERVAL_MS });
    }, [env]),
  );
}

export function venueTickerRow(t: VenueTickerRow): TickerRow {
  return {
    symbol: t.symbol,
    last: t.last ?? t.mark ?? null,
    bid: t.bid,
    ask: t.ask,
    open24h: t.open ?? null,
    high24h: t.high,
    low24h: t.low,
    change24h: t.change ?? null,
    changePct24h: t.changePct ?? null,
    baseVolume24h: t.baseVolume,
    quoteVolume24h: t.quoteVolume,
    windowStart: null,
    source: 'server',
  };
}

export const venueDoorOff = (load: Loadable<unknown>): boolean => load.status === 'refused' && load.code === VENUE_DOOR_OFF;

export type VenueModeKey = 'OPEN' | 'PRELAUNCH' | 'LIMIT_ONLY' | 'HALTED' | 'CANCEL_ONLY' | 'REDUCE_ONLY' | 'DELISTING';

export function venueModeOf(m: VenueMarketState): VenueModeKey | null {
  if (m.listing.delisted || m.status === 'delisted') return 'DELISTING';
  if (m.listing.routing === 'stop') return 'HALTED';
  if (!m.listing.open) return 'PRELAUNCH';
  if (m.status === null) return null;
  if (m.status === 'halted') return 'HALTED';
  if (m.status === 'cancel_only') return 'CANCEL_ONLY';
  if (m.session.known && m.session.value.state === 'closed') return 'HALTED';
  if (m.status === 'limit_only') return 'LIMIT_ONLY';
  if (m.listing.routing === 'close_only') return 'REDUCE_ONLY';
  return 'OPEN';
}

export function venueListingOf(m: VenueMarketState): ListingState {
  if (!m.listing.open) return 'upcoming';
  if (m.listing.delisted || m.status === 'delisted') return 'delisted';
  if (m.listing.delistsAt !== null) return 'delisting';
  return venueModeOf(m) === 'OPEN' ? 'open' : 'halted';
}

export function venueMarketRow(m: VenueMarketState): MarketRow {
  const listing = venueListingOf(m);
  return {
    symbol: m.symbol,
    base: m.baseAsset,
    quote: m.quoteAsset,
    orderable: listing === 'open' && m.assetClass !== 'equity',
    tickSize: m.tickSize,
    lotSize: m.lotSize,
    minAmount: null,
    listedAt: m.listing.opensAt,
    listing,
    delistsAt: m.listing.delistsAt,
    assetClass: m.assetClass ?? null,
    venue: true,
  };
}

export function venueListingStatuses(states: VenueMarketStates): Readonly<
  Record<
    string,
    {
      separateFromSpot: boolean;
      sessionOpen: boolean | null;
      opensAt: number | null;
      maintenance: MaintenanceWindowSoon | null;
    }
  >
> {
  const out: Record<
    string,
    { separateFromSpot: boolean; sessionOpen: boolean | null; opensAt: number | null; maintenance: MaintenanceWindowSoon | null }
  > = {};
  for (const m of states.value.markets) {
    const sess = m.session.known ? m.session.value : null;
    const shut = sess?.state === 'closed';
    const reopens = shut && sess?.reopensAt ? Date.parse(sess.reopensAt) : Number.NaN;
    out[m.symbol] = {
      separateFromSpot: false,
      sessionOpen: sess ? !shut : null,
      opensAt: Number.isNaN(reopens) ? null : reopens,
      maintenance: maintenanceOf(m.upcomingMaintenance),
    };
  }
  return out;
}
