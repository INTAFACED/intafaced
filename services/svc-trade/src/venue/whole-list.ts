import type { AsOf, UserVenue, UserVenueAccount, UserVenueOrder } from '@intafaced/venue-contracts';
import { inOrderLane, requestLane } from './venue-lane.js';

/** With the orders, and in our own jobs that run in no lane, a list is always read whole. */
const readsWhole = (): boolean => [null, 'order'].includes(requestLane());

type Orders = AsOf<readonly UserVenueOrder[]>;

/**
 * Every order that stands there, also one that was placed on the exchange's own page a moment ago. In the other lanes a list can lack that one for some
 * minutes. So whoever acts on an order that is NOT in a list asks here first.
 */
export const wholeList = (venue: UserVenue, account: UserVenueAccount): Promise<Orders> =>
  readsWhole() ? venue.openOrders(account) : inOrderLane(() => venue.openOrders(account));

/**
 * What stands there, and each of `ids` for certain if it stands. Only one that is missing costs a second read. `isOurs`: an order that we sent is never
 * missing from a list while it stands, so a cancel of one that just filled isn't held up by that read.
 */
export async function listNaming(
  { venue, account }: { readonly venue: UserVenue; readonly account: UserVenueAccount },
  ids: Iterable<string>,
  isOurs: (id: string) => Promise<boolean> = async () => false,
): Promise<Orders> {
  const read = await venue.openOrders(account);
  if (readsWhole()) return read;
  const there = new Set(read.value.flatMap((one) => [one.venueClientOrderId?.toLowerCase(), one.venueOrderId?.toLowerCase()]));
  for (const id of ids) if (!there.has(id.toLowerCase()) && !(await isOurs(id))) return wholeList(venue, account);
  return read;
}
