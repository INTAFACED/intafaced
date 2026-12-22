import { createContext, useContext, useMemo } from 'react';
import type { VenueMarket } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarketState, VenueMarketStates } from '../../../data/venue-market-states';
import { useVenueRead } from './shared-read';
import { useVenueApi } from './venue-words';

const TIERS_EVERY_MS = 60_000;

export const PublicStatesContext = createContext<VenueMarketStates | null>(null);

export function usePublicState(symbol: string): VenueMarketState | null {
  return useContext(PublicStatesContext)?.value.markets.find((one) => one.symbol === symbol) ?? null;
}

export function useWithPublicTiers(market: VenueMarket): VenueMarket {
  const venue = useVenueApi();
  const open = usePublicState(market.symbol) !== null;
  const read = useVenueRead(
    (signal) => (open ? venue.riskLimits(market.symbol, signal) : Promise.resolve(null)),
    open ? `risk-limits:${market.symbol}` : 'risk-limits:off',
    TIERS_EVERY_MS,
  );
  const limits = open && read.data?.symbol === market.symbol ? read.data : null;
  return useMemo(
    () => (limits ? { ...market, marginTiers: limits.tiers ? { known: true, value: limits.tiers } : { known: false } } : market),
    [market, limits],
  );
}
