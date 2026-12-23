import {
  venueMarketStatesSchema,
  venueTickersReadSchema,
  type VenueMarketState,
  type VenueMarketStates,
  type VenueTickersRead,
} from '@intafaced/contracts/trade-venue-door';
import { setPractice } from '../shared/practice';
import type { Fetcher } from './poll';
import type { DataEnv } from './queries';
import type { Source } from './source';

export type { VenueMarketState };

const INTERVAL_MS = 30_000;

/** A perpetual we delisted is offered to nobody. The person who holds it closes it from their own positions. */
const offeredOnly = (states: VenueMarketStates): VenueMarketStates => ({
  ...states,
  value: { ...states.value, markets: states.value.markets.filter((m) => m.kind === 'spot' || !m.listing.delisted) },
});

export function venueMarketStatesSource(env: DataEnv): Source<VenueMarketStates> {
  const fetcher: Fetcher<VenueMarketStates> = async (signal) => {
    const read = await env.api.rest('/venue/market-states', venueMarketStatesSchema, { signal });
    if (!read.ok) return read;
    setPractice(read.data.value.venue.practice === true);
    return { ...read, data: offeredOnly(read.data) };
  };
  return env.poller.source('venue-market-states', fetcher, { intervalMs: INTERVAL_MS });
}

export function venueTickersSource(env: DataEnv): Source<VenueTickersRead> {
  const fetcher: Fetcher<VenueTickersRead> = (signal) => env.api.rest('/venue/tickers', venueTickersReadSchema, { signal });
  return env.poller.source('venue-tickers', fetcher, { intervalMs: INTERVAL_MS });
}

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
