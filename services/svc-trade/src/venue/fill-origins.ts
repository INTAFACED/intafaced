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
  const rows: string[] | null = isLastingWire(fills.value) && isLastingWire(orders.value) ? [] : null;
  const value = fills.value.map((fill) => {
    const order = fill.origin || fill.venueClientOrderId === null ? undefined : origins.get(fill.venueClientOrderId);
    const row = order ? { ...fill, origin: orderOriginOf(order) } : fill;
    rows?.push(rowText(fill, row));
    return row;
  });
  if (rows) told.set(fills.value, { orders: orders.value, fills: lastingWire(value, `[${rows.join(',')}]`) });
  return { ...fills, value };
}

/** How long an account whose orders were not all in the list read beside the trades is read the slow way: first the trades, then the orders. */
const READ_AFTER_MS = 10 * 60_000;
const readAfter = new Map<string, number>();

/**
 * The fills with their origins, both lists read side by side. That is only good when it names every order: one that came into the list while the
 * trades were loading is missing from it, however old its trade is. Then, or when that read failed or answers for another account, the orders are
 * read anew after the fills. An account with trades so old that the venue no longer lists their orders would pay that twice each time, so for it
 * the fills come first for a while.
 */
export async function fillsWithOrigins(
  venue: Pick<UserVenue, 'fills' | 'orderHistory'>,
  account: UserVenueAccount,
  since: Date,
): Promise<AsOf<readonly FillOfOrder[]>> {
  if (!venue.orderHistory) return venue.fills(account, since, true);
  const who = JSON.stringify([account.venueId, account.owner.toLowerCase(), account.subAccount]);
  const until = readAfter.get(who);
  if (until !== undefined && Date.now() < until) return withOrigins(venue, account, await venue.fills(account, since, true));
  readAfter.delete(who);

  const beside = venue.orderHistory(account).catch(() => null);
  const fills = await venue.fills(account, since, true);
  if (fills.value.length === 0) return fills;
  const early = await beside;
  const told = (orders: AsOf<readonly UserVenueOrderRecord[]>) => withOrigins({ orderHistory: async () => orders }, account, fills);
  if (early && early.account === fills.account && namesEvery(early.value, fills.value)) return told(early);

  if (readAfter.size >= 5_000) readAfter.clear();
  readAfter.set(who, Date.now() + READ_AFTER_MS);
  // `fresh`, because the venue's client may still keep the very list that lacks the order.
  const orders = (await venue.orderHistory(account, { fresh: true }).catch(() => null)) ?? early;
  return orders ? told(orders) : fills;
}

function namesEvery(orders: readonly UserVenueOrderRecord[], fills: readonly UserVenueFill[]): boolean {
  const listed = new Set(orders.map(({ order }) => order.venueClientOrderId));
  return fills.every((fill) => fill.origin !== undefined || fill.venueClientOrderId === null || listed.has(fill.venueClientOrderId));
}
