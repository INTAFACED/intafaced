import {
  orderOriginOf,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type VenueOrderOrigin,
} from '@intafaced/venue-contracts';

export type FillOfOrder = Omit<UserVenueFill, 'origin'> & { readonly origin?: VenueOrderOrigin };

/**
 * The fills, each with what its order was: placed by the person, their stop or target, or the venue itself. A venue lists only
 * its newest orders, so a fill whose order isn't among them comes without an origin: what ended that trade is not known, and
 * nobody may call it the person's own hand. The same holds while the list can't be read, because the fills are good without it.
 * That the venue closed it by force stands on the fill itself, however old it is.
 */
export async function withOrigins(
  venue: Pick<UserVenue, 'orderHistory'>,
  account: UserVenueAccount,
  fills: AsOf<readonly UserVenueFill[]>,
): Promise<AsOf<readonly FillOfOrder[]>> {
  if (fills.value.length === 0) return fills;
  const orders = await (venue.orderHistory?.(account) ?? Promise.resolve(null)).catch(() => null);
  if (!orders) return fills;
  const origins = new Map(
    orders.value.flatMap(({ order }) => (order.venueClientOrderId ? [[order.venueClientOrderId, order] as const] : [])),
  );
  return {
    ...fills,
    value: fills.value.map((fill) => {
      if (fill.origin) return fill;
      const order = fill.venueClientOrderId === null ? undefined : origins.get(fill.venueClientOrderId);
      return order ? { ...fill, origin: orderOriginOf(order) } : fill;
    }),
  };
}
