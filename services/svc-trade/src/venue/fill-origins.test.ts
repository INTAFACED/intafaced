import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenue, UserVenueAccount, UserVenueFill, UserVenueOrder, UserVenueOrderRecord } from '@intafaced/venue-contracts';
import { withOrigins } from './fill-origins.js';

const account: UserVenueAccount = { venueId: 'practice', owner: '0x01', subAccount: null };
const fill = (id: string | null) => partial<UserVenueFill>({ fillId: `f-${id}`, venueClientOrderId: id });
const listed = (id: string, origin: UserVenueOrder['origin']): UserVenueOrderRecord => ({
  placedAt: new Date(0),
  order: partial<UserVenueOrder>({ venueClientOrderId: id, origin }),
});
const fills = { venueId: 'practice', asOf: new Date(0), value: [fill('stop'), fill('target'), fill('mine'), fill('older'), fill(null)] };

describe('what the order of a fill was', () => {
  // Catches: a trade that its own stop ended, told months later as "ended by hand" (intafaced#17450).
  it('names the stop, the target and the order of the person, and says nothing where the venue no longer lists the order', async () => {
    const value = [listed('stop', 'stop'), listed('target', 'take_profit'), listed('mine', 'user')];
    const venue: Pick<UserVenue, 'orderHistory'> = { orderHistory: async () => ({ ...fills, value }) };
    const told = await withOrigins(venue, account, fills);
    expect(told.value.map((one) => one.origin)).toEqual(['stop', 'take_profit', 'user', undefined, undefined]);
  });

  // Catches: a trade that the venue closed by force told as one whose ending nobody knows, because its order is off the list by now.
  it('keeps what the venue said on the fill itself, whatever the list of orders says or doesn’t', async () => {
    const forced = { ...fills, value: [{ ...fill('older'), origin: 'liquidation' as const }] };
    const lists: UserVenue['orderHistory'][] = [
      async () => ({ ...fills, value: [listed('older', 'user')] }),
      async () => ({ ...fills, value: [] }),
    ];
    for (const orderHistory of lists) expect((await withOrigins({ orderHistory }, account, forced)).value).toEqual(forced.value);
  });

  it('gives the fills without it when the orders can’t be read', async () => {
    const venue: Pick<UserVenue, 'orderHistory'> = { orderHistory: () => Promise.reject(new Error('TEST: the order history failed')) };
    expect(await withOrigins(venue, account, fills)).toEqual(fills);
  });
});
