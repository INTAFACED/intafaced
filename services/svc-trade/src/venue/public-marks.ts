import {
  VenueRefusalError,
  isTestVenue,
  type AsOf,
  type UserVenue,
  type VenueMarksListener,
  type VenueMarksUpdate,
} from '@intafaced/venue-contracts';

const LISTING_KEPT_MS = 60_000;

export interface PublicMarksListener {
  readonly onMarks: (update: AsOf<VenueMarksUpdate> & { readonly test: boolean }) => void;
  readonly onRefusal: VenueMarksListener['onRefusal'];
}

export async function watchPublicMarks(
  door: {
    venue(): Promise<Pick<UserVenue, 'venue' | 'watchMarks'>>;
    markets(): Promise<{ readonly value: readonly { readonly symbol: string }[] }>;
  },
  listener: PublicMarksListener,
  now: () => number = Date.now,
): Promise<() => void> {
  const venue = await door.venue();
  if (!venue.watchMarks)
    throw new VenueRefusalError({
      venueId: venue.venue.id,
      code: 'not_offered',
      detail: `${venue.venue.displayName} does not push its marks`,
    });
  const test = isTestVenue(venue.venue);
  let listed = new Set((await door.markets()).value.map((m) => m.symbol));
  let readAt = now();
  const readAgain = () => {
    if (now() - readAt < LISTING_KEPT_MS) return;
    readAt = now();
    door.markets().then(
      ({ value }) => void (listed = new Set(value.map((m) => m.symbol))),
      () => undefined,
    );
  };
  return venue.watchMarks({
    onMarks: (update) => {
      readAgain();
      const { whole, marks } = update.value;
      listener.onMarks({ ...update, value: { whole, marks: marks.filter(({ symbol }) => listed.has(symbol)) }, test });
    },
    onRefusal: listener.onRefusal,
  });
}
