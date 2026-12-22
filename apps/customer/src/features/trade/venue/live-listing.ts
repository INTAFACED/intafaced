import { useMemo, useRef } from 'react';
import { tellVenueMarks, type VenueMarks } from '../../../data';
import { useWhenSet } from '../../../shared/outside';
import { useRunning } from '../../../shared/running';
import type { VenueMarket } from '../venue-api';
import { useVenueRead, type SharedRead } from './shared-read';
import { useVenueApi } from './venue-words';

const LISTING_EVERY_MS = 5_000;

const NO_MARKS: VenueMarks = {};
const marksOf = (listing: readonly VenueMarket[]): VenueMarks =>
  Object.fromEntries(listing.flatMap((m) => (m.mark.known ? [[m.symbol, m.mark.value]] : [])));

const DESK_MARKS = { start: () => undefined, stop: () => tellVenueMarks(null) };

export function withoutFigures(market: VenueMarket): VenueMarket {
  return {
    ...market,
    mark: { known: false },
    funding: { known: false },
    feed: { known: false },
    ...(market.openInterest ? { openInterest: { known: false } } : {}),
    ...(market.priceBand ? { priceBand: { known: false } } : {}),
  };
}

export interface LiveListing extends SharedRead<{ readonly value: VenueMarket[]; readonly asOf: string }> {
  readonly kept: VenueMarket[] | null;
  readonly listing: VenueMarket[] | null;
}

export function useLiveListing(): LiveListing {
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.markets(signal), 'venue-markets', LISTING_EVERY_MS);
  const last = useRef<VenueMarket[] | null>(null);
  if (read.data) last.current = read.data.value;
  const kept = last.current;
  const listing = read.data?.value ?? (kept && read.failure ? kept.map(withoutFigures) : null);
  useRunning(DESK_MARKS);
  useWhenSet(
    useMemo(() => (read.data ? marksOf(read.data.value) : NO_MARKS), [read.data]),
    tellVenueMarks,
  );
  return { ...read, kept, listing };
}
