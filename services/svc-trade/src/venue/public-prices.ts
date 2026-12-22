import {
  VenueRefusalError,
  isTestVenue,
  type AsOf,
  type UserVenue,
  type VenuePricesListener,
  type VenuePricesUpdate,
} from '@intafaced/venue-contracts';

const LISTING_KEPT_MS = 60_000;

export interface PublicPricesListener {
  readonly onPrices: (update: AsOf<VenuePricesUpdate> & { readonly test: boolean }) => void;
  readonly onRefusal: VenuePricesListener['onRefusal'];
}

export async function watchPublicPrices(
  door: {
    venue(): Promise<Pick<UserVenue, 'venue' | 'watchPrices'>>;
    markets(): Promise<{ readonly value: readonly { readonly symbol: string }[] }>;
  },
  listener: PublicPricesListener,
  now: () => number = Date.now,
): Promise<() => void> {
  const venue = await door.venue();
  if (!venue.watchPrices)
    throw new VenueRefusalError({
      venueId: venue.venue.id,
      code: 'not_offered',
      detail: `${venue.venue.displayName} does not push its prices`,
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
  return venue.watchPrices({
    onPrices: (update) => {
      readAgain();
      const prices = update.value.prices.filter((price) => listed.has(price.symbol));
      if (update.value.whole || prices.length > 0) listener.onPrices({ ...update, value: { whole: update.value.whole, prices }, test });
    },
    onRefusal: listener.onRefusal,
  });
}
