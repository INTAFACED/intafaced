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

  // Catches: a trade whose order came into the list a moment after it is told without its origin, because that list is now read beside the trades.
  it('reads both lists side by side, and the orders once more only behind a trade of this minute or another account', async () => {
    const steps: string[] = [];
    const slowly = async <T>(what: string, answer: () => T): Promise<T> => {
      steps.push(what);
      await new Promise((go) => setTimeout(go, 5));
      steps.push(`${what} here`);
      return answer();
    };
    const read = async (filledAt: Date, { listedLate = false, owners = ['1', '1'] }: { listedLate?: boolean; owners?: string[] } = {}) => {
      steps.length = 0;
      let asked = 0;
      const got = await fillsWithOrigins(
        {
          fills: () => slowly('fills', () => ({ ...fills, account: '1', value: [{ ...fill('stop'), filledAt }] })),
          orderHistory: () => {
            const turn = asked++;
            const value = listedLate && turn === 0 ? [] : [listed('stop', 'stop')];
            return slowly('orders', () => ({ ...fills, account: owners[turn] ?? '1', value }));
          },
        },
        account,
        new Date(0),
      );
      return [got.value.map((one) => one.origin), asked];
    };
    expect(await read(new Date(Date.now() - 3_600_000))).toEqual([['stop'], 1]);
    expect(steps.slice(0, 2)).toEqual(['orders', 'fills']);
    expect(await read(new Date(), { listedLate: true })).toEqual([['stop'], 2]);
    expect(await read(new Date(0), { owners: ['2', '1'] })).toEqual([['stop'], 2]);
  });

  it('gives the fills without origins when there are no orders to read, and refuses with the fills', async () => {
    const lists = { ...fills, value: [fill('stop')] };
    expect(await fillsWithOrigins({ fills: async () => lists }, account, new Date(0))).toBe(lists);
    const failed = () => Promise.reject(new Error('TEST: not read'));
    expect(await fillsWithOrigins({ fills: async () => lists, orderHistory: failed }, account, new Date(0))).toBe(lists);
    await expect(fillsWithOrigins({ fills: failed, orderHistory: failed }, account, new Date(0))).rejects.toThrow('TEST: not read');
  });
});
