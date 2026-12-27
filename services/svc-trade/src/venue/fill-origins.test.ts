import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import {
  encodeVenueWire,
  lastingWire,
  venueWireText,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueOrder,
  type UserVenueOrderRecord,
} from '@intafaced/venue-contracts';
import { fillsWithOrigins, withOrigins } from './fill-origins.js';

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

  // Catches: the fills of one account told by the orders of the one that took its place behind the same address a moment later.
  it('says nothing by the orders of another account', async () => {
    const orderHistory = async () => ({ ...fills, account: '2', value: [listed('stop', 'stop')] });
    const asked = { ...fills, account: '1' };
    expect(await withOrigins({ orderHistory }, account, asked)).toEqual(asked);
    expect((await withOrigins({ orderHistory }, account, { ...fills, account: '2' })).value[0]?.origin).toBe('stop');
  });

  it('gives the fills without it when the orders can’t be read', async () => {
    const venue: Pick<UserVenue, 'orderHistory'> = { orderHistory: () => Promise.reject(new Error('TEST: the order history failed')) };
    expect(await withOrigins(venue, account, fills)).toEqual(fills);
  });

  // Catches: a trade that still reads as "ended by hand" after the venue listed the stop that ended it, because an earlier answer was kept.
  it('tells the same lists once, and a new order at once', async () => {
    const kept = { ...fills, value: lastingWire([fill('stop')]) };
    const venueWith = (value: readonly UserVenueOrderRecord[]) => ({ orderHistory: async () => ({ ...fills, value }) });
    const before = venueWith(lastingWire([]));
    const first = await withOrigins(before, account, kept);
    expect((await withOrigins(before, account, kept)).value).toBe(first.value);
    const after = await withOrigins(venueWith(lastingWire([listed('stop', 'stop')])), account, kept);
    expect(after.value.map((one) => one.origin)).toEqual(['stop']);
  });

  // Catches: yesterday's label or amount in the JSON after an order is relabelled, falls off the list or belongs to another account.
  it('writes exactly the current fills and origins when a trade extends the history', async () => {
    const first = { ...fill('one'), amount: 1234567890123456789n, filledAt: new Date(1) };
    const next = { ...fill('two'), origin: 'liquidation' as const, filledAt: new Date(2) };
    const read = async (rows: UserVenueFill[], orders: UserVenueOrderRecord[], owner = '0x01') => {
      const history = { ...fills, account: owner, value: lastingWire(orders) };
      const answer = await withOrigins(
        { orderHistory: async () => history },
        { ...account, owner },
        { ...history, value: lastingWire(rows) },
      );
      expect(venueWireText(answer)).toBe(JSON.stringify(encodeVenueWire(answer)));
      return answer;
    };
    const start = await read([first], [listed('one', 'user')]);
    const extended = await read([first, next], [listed('one', 'user'), listed('two', 'stop')]);
    expect(extended.value.map((row) => row.origin)).toEqual(['user', 'liquidation']);
    expect((await read([first, next], [listed('one', 'stop')])).value[0]?.origin).toBe('stop');
    expect((await read([first, next], [])).value[0]?.origin).toBeUndefined();
    await read([{ ...first, amount: 1n }], [listed('one', 'user')], '0x02');
    expect(venueWireText(start)).toBe(JSON.stringify(encodeVenueWire(start)));
  });

  describe('read side by side', () => {
    const HOUR_AGO = Date.now() - 3_600_000;
    const ordersOf = (...ids: string[]) => ids.map((id) => listed(id, 'stop'));
    let people = 0;
    /** One venue whose answers to each kind of question come one after the other, the last one staying. An `Error` is a read that fails. */
    const venueOf = (answers: {
      fills?: readonly (readonly UserVenueFill[])[];
      orders: readonly (readonly UserVenueOrderRecord[] | Error)[];
      owners?: readonly string[];
    }) => {
      const steps: string[] = [];
      let [asked, listsAsked] = [0, 0];
      const slowly = async <T>(what: string, value: T): Promise<T> => {
        steps.push(what);
        await new Promise((resolve) => setTimeout(resolve, 1));
        steps.push(`${what} here`);
        return value;
      };
      const venue: Pick<UserVenue, 'fills' | 'orderHistory'> = {
        fills: () => {
          const lists = answers.fills ?? [[{ ...fill('stop'), filledAt: new Date(HOUR_AGO) }]];
          return slowly('fills', { ...fills, account: '1', value: lists[Math.min(listsAsked++, lists.length - 1)]! });
        },
        orderHistory: async (_, opts) => {
          const turn = asked++;
          const value = answers.orders[Math.min(turn, answers.orders.length - 1)]!;
          const got = await slowly(opts?.fresh ? 'orders anew' : 'orders', value);
          if (got instanceof Error) throw got;
          return { ...fills, account: answers.owners?.[turn] ?? '1', value: got };
        },
      };
      const owner = `0xperson${people++}`;
      const look = async () => {
        steps.length = 0;
        const got = await fillsWithOrigins(venue, { ...account, owner }, new Date(0));
        return got.value.map((one) => one.origin);
      };
      return { look, steps };
    };

    it('takes the time of one read when the list names every order', async () => {
      const { look, steps } = venueOf({ orders: [ordersOf('stop')] });
      expect(await look()).toEqual(['stop']);
      expect(steps.slice(0, 2)).toEqual(['orders', 'fills']);
      expect(steps).toHaveLength(4);
    });

    // Catches: a stop that came into the list while the trades were loading told as an ending nobody knows, because its trade is 61 seconds old.
    it.each([0, 61_000, 3_600_000, 86_400_000])(
      'names an order that came into the list while the trades were loading, %d ms after its trade',
      async (age) => {
        const filledAt = new Date(Date.now() - age);
        const { look } = venueOf({ fills: [[{ ...fill('stop'), filledAt }]], orders: [[], ordersOf('stop')] });
        expect(await look()).toEqual(['stop']);
      },
    );

    // Catches: every ending unknown because the one read that went beside the trades failed, although the next one works.
    it('reads the orders anew when the read beside the trades failed', async () => {
      const { look, steps } = venueOf({ orders: [new Error('TEST: not read'), ordersOf('stop')] });
      expect(await look()).toEqual(['stop']);
      expect(steps.at(-1)).toBe('orders anew here');
    });

    it('reads the orders anew when another account came to stand there in between', async () => {
      const { look } = venueOf({ orders: [ordersOf('stop')], owners: ['2', '1'] });
      expect(await look()).toEqual(['stop']);
    });

    // Catches: two reads of the orders at each look, for somebody whose oldest trades the venue no longer lists an order for.
    it('goes on as before for an account whose orders are not all listed: the trades first, then one read of the orders', async () => {
      const { look, steps } = venueOf({ fills: [[fill('stop'), fill('older')]], orders: [ordersOf('stop')] });
      expect(await look()).toEqual(['stop', undefined]);
      expect(steps.filter((step) => step === 'orders anew')).toHaveLength(1);
      for (let again = 0; again < 3; again++) {
        expect(await look()).toEqual(['stop', undefined]);
        expect(steps).toEqual(['fills', 'fills here', 'orders', 'orders here']);
      }
    });

    it('keeps what the first list named when the second read fails', async () => {
      const { look } = venueOf({ fills: [[fill('stop'), fill('late')]], orders: [ordersOf('stop'), new Error('TEST: not read')] });
      expect(await look()).toEqual(['stop', undefined]);
    });

    it('gives the fills without origins when there are no orders to read, and refuses with the fills', async () => {
      const lists = { ...fills, value: [fill('stop')] };
      const somebody = { ...account, owner: '0xnobody' };
      expect(await fillsWithOrigins({ fills: async () => lists }, somebody, new Date(0))).toBe(lists);
      const failed = () => Promise.reject(new Error('TEST: not read'));
      expect(await fillsWithOrigins({ fills: async () => lists, orderHistory: failed }, somebody, new Date(0))).toBe(lists);
      await expect(fillsWithOrigins({ fills: failed, orderHistory: failed }, account, new Date(0))).rejects.toThrow('TEST: not read');
    });
  });
});
