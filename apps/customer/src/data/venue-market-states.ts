import { useMemo } from 'react';
import { useDataEnv, useSource } from './hooks';
import type { Loadable } from './types';
import {
  venueMarketStatesSource,
  venueSparklinesSource,
  venueTickersSource,
  type VenueMarketStates,
  type VenueSparkline,
  type VenueTickersRead,
} from './venue-markets';

export * from './venue-markets';

export function useVenueMarketStates(): Loadable<VenueMarketStates> {
  const env = useDataEnv();
  return useSource(useMemo(() => venueMarketStatesSource(env), [env]));
}

export function useVenueTickers(): Loadable<VenueTickersRead> {
  const env = useDataEnv();
  return useSource(useMemo(() => venueTickersSource(env), [env]));
}

export function useVenueSparklines(symbols: readonly string[]): Loadable<Record<string, VenueSparkline>> {
  const env = useDataEnv();
  const key = [...new Set(symbols)].join(',');
  return useSource(useMemo(() => venueSparklinesSource(env, key ? key.split(',') : []), [env, key]));
}
