import { useContext, useMemo, useRef } from 'react';
import {
  streamedMarksDown,
  tellStreamedMarks,
  tellVenueMarks,
  useMarksStreaming,
  useVenueMarks,
  venueMarksUnread,
  type VenueMarks,
} from '../../../data';
import { useWhenSet } from '../../../shared/outside';
import { useRunning } from '../../../shared/running';
import type { VenueMarket } from '../venue-api';
import { useVenueRead, VenueReadContext, watchLive, type SharedRead } from './shared-read';
import { useVenueApi } from './venue-words';

const LISTING_EVERY_MS = 5_000;
const LISTING_WHILE_STREAMING_MS = 10_000;
const NAMES_EVERY_MS = 60_000;

const marksOf = (listing: readonly VenueMarket[]): VenueMarks =>
  Object.fromEntries(listing.flatMap((m) => (m.mark.known ? [[m.symbol, m.mark.value]] : [])));

let desks = 0;
let stopStream: () => void = () => undefined;
const deskMarks = (streams: boolean) => ({
  start: () => {
    desks += 1;
    if (desks > 1 || !streams) return;
    stopStream = watchLive(
      { ch: 'marks' },
      { update: (told) => (told.ch === 'marks' ? tellStreamedMarks(told) : undefined), down: streamedMarksDown },
    );
  },
  stop: () => {
    desks -= 1;
    if (desks > 0) return;
    stopStream();
    stopStream = () => undefined;
    lastRead = null;
    tellVenueMarks(null);
  },
});
const STREAMED = deskMarks(true);
const READ_ONLY = deskMarks(false);

let lastRead: readonly VenueMarket[] | 'unread' | null = null;
const tellRead = (read: readonly VenueMarket[] | 'unread') => {
  if (read === lastRead) return;
  lastRead = read;
  if (read === 'unread') venueMarksUnread();
  else tellVenueMarks(marksOf(read));
};

function atMarks(listing: readonly VenueMarket[], marks: VenueMarks | null): VenueMarket[] {
  return listing.map((m) => {
    const mark = m.kind === 'perpetual' ? marks?.[m.symbol] : undefined;
    return mark === undefined || (m.mark.known && m.mark.value === mark) ? m : { ...m, mark: { known: true, value: mark } };
  });
}

function withoutFigures(market: VenueMarket): VenueMarket {
  return {
    ...market,
    mark: { known: false },
    funding: { known: false, unread: true },
    feed: { known: false },
    ...(market.openInterest ? { openInterest: { known: false } } : {}),
    ...(market.priceBand ? { priceBand: { known: false } } : {}),
  };
}

export interface LiveListing extends SharedRead<{ readonly value: VenueMarket[]; readonly asOf: string }> {
  readonly kept: VenueMarket[] | null;
  readonly listing: VenueMarket[] | null;
}

export function useListingRead(wanted = true) {
  const venue = useVenueApi();
  const everyMs = useMarksStreaming() ? LISTING_WHILE_STREAMING_MS : LISTING_EVERY_MS;
  return useVenueRead((signal) => venue.markets(signal), wanted ? 'venue-markets' : null, everyMs);
}

/** For a page that names markets without listing them: it learns which two read alike, so `deskName` keeps those apart. */
export function useAlikeNames(): void {
  const venue = useVenueApi();
  useVenueRead((signal) => venue.markets(signal), 'venue-markets', NAMES_EVERY_MS);
}

export function useLiveListing(): LiveListing {
  const read = useListingRead();
  const streaming = useMarksStreaming();
  const marks = useVenueMarks();
  const last = useRef<VenueMarket[] | null>(null);
  if (read.data) last.current = read.data.value;
  const kept = last.current;
  const listed = read.data?.value ?? (kept && read.failure ? kept.map(withoutFigures) : null);
  const listing = useMemo(() => (listed && streaming ? atMarks(listed, marks) : listed), [listed, streaming, marks]);
  useRunning(useContext(VenueReadContext) ? READ_ONLY : STREAMED);
  useWhenSet(read.failure ? 'unread' : (read.data?.value ?? null), tellRead);
  return { ...read, kept, listing };
}
