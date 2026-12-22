import { useMemo } from 'react';
import { venueBookReadSchema, type VenueBookRead } from '@intafaced/contracts/trade-venue-door';
import { useDataEnv, useSource } from './hooks';
import { constantSource } from './source';
import type { Loadable } from './types';

export type { VenueBookRead };

const DEPTH = 12;
const INTERVAL_MS = 10_000;

export function useVenuePublicBook(symbol: string | null): Loadable<VenueBookRead> {
  const env = useDataEnv();
  return useSource(
    useMemo(
      () =>
        symbol
          ? env.poller.source(
              `venue-public-book:${symbol}`,
              (signal) => env.api.rest('/venue/public-book', venueBookReadSchema, { query: { symbol, depth: String(DEPTH) }, signal }),
              { intervalMs: INTERVAL_MS },
            )
          : constantSource<VenueBookRead>({ status: 'empty' }),
      [env, symbol],
    ),
  );
}
