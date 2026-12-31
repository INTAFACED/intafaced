import { expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import { partial } from '@intafaced/service-kit/testing';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import {
  decodeVenueWire,
  encodeVenueWire,
  type AccountBefore,
  type AccountReading,
  type AccountTrades,
  type AsOf,
} from '@intafaced/venue-contracts';
import { accountLookRouter, Lookers, type AccountCopyDoor } from './account-copy.js';

type Venue = Awaited<ReturnType<AccountCopyDoor['venue']>>;

const VISITOR = '11111111-1111-4111-8111-111111111111';
const ADDRESS = `0x${'c0'.repeat(20)}`;
const reading: AccountReading = {
  id: '1-1',
  state: 'reading',
  book: null,
  ahead: 0,
  failure: null,
  byKey: false,
  others: [],
  found: null,
};

const BEFORE: AccountBefore = {
  state: 'here',
  lent: true,
  tradesFrom: new Date('2026-12-01T00:00:00Z'),
  closed: [{ symbol: 'BTC-PERP', side: 'long', result: a('11.75'), filledAt: new Date('2026-12-20T00:00:00Z') }],
  fills: [],
};

function look(lookers = new Lookers(), past = BEFORE) {
  const visitorReading = vi.fn(async () => ({ venueId: 'practice', value: reading, asOf: new Date(), reportedAt: new Date() }));
  // The exchange is another service, so its answer comes over the wire between them.
  const visitorBefore = vi.fn(async (_visitor: string, id: string) =>
    decodeVenueWire<AsOf<AccountBefore | null>>(
      JSON.parse(
        JSON.stringify(
          encodeVenueWire({ venueId: 'practice', value: id === reading.id ? past : null, asOf: new Date(), reportedAt: new Date() }),
        ),
      ),
    ),
  );
  const venue = partial<Venue>({ venue: partial<Venue['venue']>({ displayName: 'Practice' }), visitorReading, visitorBefore });
  const door = partial<AccountCopyDoor>({ venue: async () => venue });
  const from = (callerIp?: string) =>
    accountLookRouter(door, lookers).createCaller({
      principal: null,
      service: null,
      region: 'XX',
      requestId: 'r',
      ...(callerIp ? { callerIp } : {}),
    } as Context);
  return { from, visitorReading };
}

it('somebody who is nobody here may have an account read, and asks how far it is as often as they like', async () => {
  const { from, visitorReading } = look();
  expect(await from('203.0.113.7').read({ visitor: VISITOR, address: ADDRESS })).toEqual({ reading });
  for (let i = 0; i < 40; i++) expect(await from('203.0.113.7').read({ visitor: VISITOR })).toEqual({ reading });
  expect(visitorReading).toHaveBeenCalledWith(VISITOR, { address: ADDRESS });
  expect(visitorReading).toHaveBeenLastCalledWith(VISITOR, null);
});

// Catches: our server used to hammer the exchange, under one name or many, and a whole home that counts as many homes.
it('one place on the internet has ten accounts read in a minute, whatever name it gives', async () => {
  let now = 0;
  const { from, visitorReading } = look(new Lookers(() => now));
  const ask = (ip?: string, i = 0) => from(ip).read({ visitor: VISITOR.replace(/1$/, String(i % 10)), address: ADDRESS });
  for (let i = 0; i < 10; i++) expect((await ask('2001:db8:1:2::1', i)).reading).toMatchObject({ failure: null });
  expect((await ask('2001:db8:1:2:9:9:9:9')).reading).toMatchObject({ state: 'failed', failure: 'too_often' });
  expect(visitorReading).toHaveBeenCalledTimes(10);
  expect((await ask('2001:db8:1:3::1')).reading).toMatchObject({ failure: null });
  expect((await ask('203.0.113.7')).reading).toMatchObject({ failure: null });
  now += 61_000;
  expect((await ask('2001:db8:1:2::1')).reading).toMatchObject({ failure: null });
  // and not more than sixty in an hour
  for (let i = 0; i < 200; i++) {
    now += 10_000;
    await ask('198.51.100.1', i);
  }
  const an = new Lookers(() => now);
  const hour = Array.from({ length: 200 }, () => ((now += 10_000), an.may('198.51.100.1'))).filter(Boolean);
  expect(hour).toHaveLength(60);
});

// Catches: what an account did before told to somebody with another reading, or under a name that isn't theirs.
it('what the account did before is told for this one reading, exact and in words of the wire', async () => {
  const { from } = look();
  expect(await from('203.0.113.7').before({ visitor: VISITOR, reading: '1-1' })).toEqual({
    before: {
      state: 'here',
      lent: true,
      from: '2026-12-01T00:00:00.000Z',
      closed: [{ symbol: 'BTC-PERP', side: 'long', result: '11.75', closedAt: '2026-12-20T00:00:00.000Z' }],
      fills: [],
    },
  });
  expect(await from('203.0.113.7').before({ visitor: VISITOR, reading: '1-2' })).toEqual({ before: null });
  await expect(from('203.0.113.7').before({ visitor: 'me', reading: '1-1' })).rejects.toThrow();
});

// Catches: how a trade went said of an account that we lend, where any one figure can tell whose it is, or a cost we don't know said as nothing.
it('how a closed trade went is told of a pasted account in exact words, and never of a lent one', async () => {
  const trade = {
    openAt: new Date('2026-12-20T09:41:07.123Z'),
    size: a('0.031'),
    entryPrice: a('100000.5'),
    closePrice: a('100403.725806451612903226'),
    pricePnl: a('12.5'),
    feesTotal: a('0.75'),
    fills: 2,
  };
  const ask = async (lent: boolean, funding = true) => {
    const past = { ...BEFORE, lent, closed: [{ ...BEFORE.closed[0]!, trade: { ...trade, ...(funding && { fundingTotal: a('-0.35') }) } }] };
    return (await look(new Lookers(), past).from('203.0.113.7').before({ visitor: VISITOR, reading: '1-1' })).before!.closed[0]!;
  };
  const told = await ask(false);
  expect(told.trade).toEqual({
    openedAt: '2026-12-20T09:41:07.123Z',
    size: '0.031',
    entry: '100000.5',
    exit: '100403.725806451612903226',
    made: '12.5',
    fees: '0.75',
    fills: 2,
    funding: '-0.35',
  });
  expect((await ask(false, false)).trade!.funding).toBeNull();
  expect(await ask(true)).toEqual({ symbol: 'BTC-PERP', side: 'long', result: '11.75', closedAt: '2026-12-20T00:00:00.000Z' });
});

// Catches: an amount rounded on its way out, funding that isn't known said as nothing, and an address read for a place that asked too often.
it('the trades of a public address are told exact, and counted among what one place may have read', async () => {
  const visitorTrades = vi.fn(async () =>
    decodeVenueWire<AsOf<AccountTrades | null>>(
      JSON.parse(
        JSON.stringify(
          encodeVenueWire({
            venueId: 'practice',
            value: {
              address: ADDRESS,
              byKey: false,
              others: [],
              state: 'here',
              failure: null,
              version: 2,
              coming: 'funding',
              tradesFrom: new Date('2026-12-01T00:00:00Z'),
              trades: [
                {
                  symbol: 'BTC-PERP',
                  side: 'short',
                  result: a('-1.000001'),
                  filledAt: new Date('2026-12-20T10:00:00Z'),
                  liquidated: true,
                  trade: {
                    openAt: new Date('2026-12-20T09:00:00Z'),
                    size: a('0.1'),
                    entryPrice: a('100000'),
                    closePrice: a('100010'),
                    pricePnl: a('-1'),
                    feesTotal: a('0.000001'),
                    fills: 2,
                  },
                  held: { heldPaid: a('-0.25'), whole: false },
                },
              ],
              cut: 1,
              open: 0,
              apartResult: a('-0.000000000000000001'),
              fundingApart: null,
              coinFills: 3,
              olderUnread: false,
            } satisfies AccountTrades,
            asOf: new Date(),
            reportedAt: new Date(),
          }),
        ),
      ),
    ),
  );
  const venue = partial<Venue>({ venue: partial<Venue['venue']>({ displayName: 'Practice' }), visitorTrades });
  const door = partial<AccountCopyDoor>({ venue: async () => venue });
  const context = { principal: null, service: null, region: 'XX', requestId: 'r', callerIp: '203.0.113.9' } as Context;
  const { trades } = accountLookRouter(door).createCaller(context);
  const { past } = await trades({ visitor: VISITOR, address: ADDRESS, seen: null });
  expect(past).toMatchObject({ apart: '-0.000000000000000001', fundingApart: null, from: '2026-12-01T00:00:00.000Z', cut: 1 });
  expect(past!.trades).toEqual([
    {
      symbol: 'BTC-PERP',
      side: 'short',
      openedAt: '2026-12-20T09:00:00.000Z',
      closedAt: '2026-12-20T10:00:00.000Z',
      size: '0.1',
      entry: '100000',
      exit: '100010',
      made: '-1',
      fees: '0.000001',
      funding: '-0.25',
      fundingWhole: false,
      liquidated: true,
    },
  ]);
  for (let i = 0; i < 9; i++) await trades({ visitor: VISITOR, address: ADDRESS, seen: null });
  expect((await trades({ visitor: VISITOR, address: ADDRESS, seen: null })).past).toMatchObject({ state: 'failed', failure: 'too_often' });
  expect((await trades({ visitor: VISITOR, address: null, seen: 2 })).past).toMatchObject({ state: 'here' });
  expect(visitorTrades).toHaveBeenCalledTimes(11);
});
