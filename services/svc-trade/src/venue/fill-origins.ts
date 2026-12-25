import {
  encodeVenueWire,
  isLastingWire,
  lastingWire,
  orderOriginOf,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueOrderRecord,
  type VenueOrderOrigin,
} from '@intafaced/venue-contracts';

export type FillOfOrder = Omit<UserVenueFill, 'origin'> & { readonly origin?: VenueOrderOrigin };

interface Told {
  readonly orders: readonly UserVenueOrderRecord[];
  readonly fills: readonly FillOfOrder[];
}
/** What was told of lists that can't change any more. Every open page asks for the same ones. */
const told = new WeakMap<readonly UserVenueFill[], Told>();

// A new fill usually leaves the old rows intact. Its order can still enter or leave the
// history, so check the newly resolved origin even when the fill itself is unchanged.
const written = new WeakMap<UserVenueFill, { origin: FillOfOrder['origin']; text: string }>();

function rowText(fill: UserVenueFill, row: FillOfOrder): string {
  const prior = written.get(fill);
  if (prior && prior.origin === row.origin) return prior.text;
  const text = JSON.stringify(encodeVenueWire(row));
  written.set(fill, { origin: row.origin, text });
  return text;
}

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
  // another account came to stand there in between: its orders say nothing about these fills
  if (!orders || orders.account !== fills.account) return fills;
  const before = told.get(fills.value);
  if (before?.orders === orders.value) return { ...fills, value: before.fills };
  const origins = new Map(
    orders.value.flatMap(({ order }) => (order.venueClientOrderId ? [[order.venueClientOrderId, order] as const] : [])),
  );
  const value = fills.value.map((fill) => {
    if (fill.origin) return fill;
    const order = fill.venueClientOrderId === null ? undefined : origins.get(fill.venueClientOrderId);
    return order ? { ...fill, origin: orderOriginOf(order) } : fill;
  });
  if (isLastingWire(fills.value) && isLastingWire(orders.value)) {
    const rows = value.map((row, i) => rowText(fills.value[i]!, row));
    told.set(fills.value, { orders: orders.value, fills: lastingWire(value, `[${rows.join(',')}]`) });
  }
  return { ...fills, value };
}
