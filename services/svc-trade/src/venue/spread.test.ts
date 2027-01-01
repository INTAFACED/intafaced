import { partial } from '@intafaced/service-kit/testing';
import { describe, it, expect, vi } from 'vitest';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import {
  PRACTICE_VENUE_ID,
  venueClientOrderId,
  type UserVenueMarket,
  type UserVenueFill,
  type PlaceUserOrderIntent,
} from '@intafaced/venue-contracts';
import { TRADE_SPREAD_LIST } from '@intafaced/contracts/trade-spread-procedures';
import { NO_PAUSES } from '../controls/platform-pauses.js';
import { InMemoryVenueAlgoStore } from './venue-algo-store.js';
import { VenueAlgoOrders, type VenueAlgoDeps } from './venue-algo.js';
import { spreadPlan } from './spread.js';
import { UserVenueDoorError } from './user-venue-door.js';

const market = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  mark: { known: true, value: a('50000') },
  lotSize: a('0.00001'),
  tickSize: a('1'),
  minOrderNotional: a('10'),
} as UserVenueMarket;
const person = { userId: 'one', tier: 'basic' } as Principal;
const order = {
  owner: '0x1111111111111111111111111111111111111111',
  symbol: market.symbol,
  side: 'buy',
  minutes: 30,
  vary: true,
  slipBps: 20,
  totalQty: '5.00001',
  clientAlgoId: 'spread-1',
} as const;
function desk() {
  const store = new InMemoryVenueAlgoStore();
  let time = 0;
  const fills: UserVenueFill[] = [];
  const venue = {
    venue: { id: PRACTICE_VENUE_ID, practice: true },
    positions: async () => ({ value: [], venueId: PRACTICE_VENUE_ID, asOf: new Date(time) }),
    openOrders: async () => ({ value: [], venueId: PRACTICE_VENUE_ID, asOf: new Date(time) }),
    orderByClientId: vi.fn(async () => ({ value: null, venueId: PRACTICE_VENUE_ID, asOf: new Date(time) })),
    markets: async () => ({ value: [market], asOf: new Date(time), venueId: PRACTICE_VENUE_ID }),
    fills: async () => ({ value: fills, venueId: PRACTICE_VENUE_ID, asOf: new Date(time) }),
  };
  const send = vi.fn(async (_row: unknown, intent: PlaceUserOrderIntent) => {
    const id = venueClientOrderId(venue.venue.id, intent.clientOrderKey);
    if (!fills.some((f) => f.venueClientOrderId === id))
      fills.push({ venueClientOrderId: id, fillId: id, price: a('50000'), amount: intent.amount } as UserVenueFill);
    return { kind: 'done' as 'done' | 'pending', order: null };
  });
  const deps: VenueAlgoDeps = {
    closeSlippageBps: 500,
    door: partial<VenueAlgoDeps['door']>({
      account: async () => ({ owner: order.owner, venueId: venue.venue.id, subAccount: null }),
      venue: async () =>
        partial<import('@intafaced/venue-contracts').UserVenue>({
          ...venue,
          venue: partial<import('@intafaced/venue-contracts').UserVenue['venue']>({
            id: venue.venue.id,
            ...(venue.venue.practice ? { practice: true as const } : {}),
          }),
        }),
      byItself: partial<VenueAlgoDeps['door']['byItself']>({ off: async () => {} }),
    }),
    agent: partial<VenueAlgoDeps['agent']>({
      agent: async () => partial<Awaited<ReturnType<VenueAlgoDeps['agent']['agent']>>>({ approved: true, agentAddress: order.owner }),
      sendAsAgent: async (row, intent) => {
        if (intent.kind !== 'place_order') throw new Error('Expected an entry');
        return send(row, intent);
      },
    }),
    now: () => new Date(time),
    store,
    pauses: { snapshot: async () => NO_PAUSES, symbolPausedMs: async () => 0 },
  };
  const restart = () => new VenueAlgoOrders(deps);
  return {
    restart,
    engine: restart(),
    send,
    store,
    venue,
    fills,
    advance: () => {
      time += 30000;
    },
  };
}
describe('spreading a market order', () => {
  it('answers a missing reply once and bars late starts only for that person and key', async () => {
    const { engine, restart, store } = desk();
    expect(await engine.settleSpread(person, order.owner, order.clientAlgoId)).toBeNull();
    await expect(restart().startSpread(person, order, 'DE')).rejects.toThrow('never started');
    expect(store.rows.size).toBe(0);
    const next = { ...order, clientAlgoId: 'spread-2' };
    const id = await engine.startSpread(person, next, 'DE');
    expect(await restart().settleSpread(person, next.owner, next.clientAlgoId)).toBe(id);
    expect(await engine.settleSpread({ ...person, userId: 'other' }, next.owner, next.clientAlgoId)).toBeNull();
    expect(await engine.startSpread(person, next, 'DE')).toBe(id);
  });
  it('keeps every lot, including an uneven remainder, and the minimum on every piece', () => {
    for (const vary of [true, false])
      for (const total of ['0.012', '0.01201', '5.00001']) {
        const sizes = spreadPlan(market, a(total), { minutes: 30, vary });
        expect(sizes).toHaveLength(60);
        expect(sizes.reduce((x, y) => x + y, 0n)).toBe(a(total));
        expect(sizes.every((q) => q % market.lotSize === 0n && q >= a('0.0002'))).toBe(true);
      }
    for (const small of ['0.01199', '0.012001']) expect(() => spreadPlan(market, a(small), { minutes: 30, vary: true })).toThrow();
  });
  it('one parent on concurrent confirms, one key after losing a reply, no catch-up burst, stops just the rest', async () => {
    const { engine, store, send, advance, restart, fills } = desk();
    const [id, again] = await Promise.all([engine.startSpread(person, order, 'DE'), engine.startSpread(person, order, 'DE')]);
    expect(id).toBe(again);
    expect(store.rows.size).toBe(1);
    await expect(engine.startSpread(person, { ...order, totalQty: '5' }, 'DE')).rejects.toThrow();
    const original = send.getMockImplementation();
    if (!original) throw new Error('Missing sender');
    send.mockImplementationOnce(async (row, intent) => {
      await original(row, intent);
      return { kind: 'pending', order: null };
    });
    expect(await engine.tick()).toEqual({ sent: 0 });
    const next = restart();
    expect(await next.tick()).toEqual({ sent: 1 });
    expect(send.mock.calls[0]?.[1]).toEqual(send.mock.calls[1]?.[1]);
    expect(fills).toHaveLength(1);
    await next.changeSpread(person, { owner: order.owner, id, action: 'pause' });
    advance();
    advance();
    expect(await next.tick()).toEqual({ sent: 0 });
    await next.changeSpread(person, { owner: order.owner, id, action: 'resume' });
    advance();
    advance();
    expect(await next.tick()).toEqual({ sent: 1 });
    expect(await next.tick()).toEqual({ sent: 0 });
    await next.changeSpread(person, { owner: order.owner, id, action: 'stop' });
    advance();
    expect(await next.tick()).toEqual({ sent: 0 });
    expect(fills).toHaveLength(2);
    expect((await next.spreads(person, order.owner)).orders[0]).toMatchObject({
      id,
      average: '50000',
      status: 'cancelled',
      sent: 2,
      filled: '0.16666',
    });
    expect((await next.spreads({ ...person, userId: 'two' }, order.owner)).orders).toEqual([]);
    await expect(next.changeSpread({ ...person, userId: 'two' }, { owner: order.owner, id, action: 'stop' })).rejects.toThrow();
  });
  it('never starts on another venue and rechecks before sending', async () => {
    const { engine, venue, send } = desk();
    venue.venue.practice = false;
    await expect(engine.startSpread(person, order, 'DE')).rejects.toThrow();
    venue.venue.practice = true;
    await engine.startSpread(person, order, 'DE');
    venue.venue.practice = false;
    const warn = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await engine.tick();
    } finally {
      warn.mockRestore();
    }
    expect(send).not.toHaveBeenCalled();
  });
  it('ends at a loss pause and never retries the rest', async () => {
    const { engine, send, advance } = desk();
    await engine.startSpread(person, order, 'DE');
    await engine.tick();
    send.mockRejectedValueOnce(new UserVenueDoorError('pause', 'trade.cool_down_active', 409));
    advance();
    await engine.tick();
    advance();
    await engine.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect((await engine.spreads(person, order.owner)).orders[0]?.status).toBe('failed');
  });
});

it('fixes the guard once, and ends even a paused schedule if it has fired or disappeared', async () => {
  const { engine, send, store, advance, restart } = desk();
  const id = await engine.startSpread(person, { ...order, stop: '49000' }, 'DE');
  const read = async () => TRADE_SPREAD_LIST.output.parse(await restart().spreads(person, order.owner)).orders[0];
  expect((await read())?.monitoredStopId).toBeNull();
  await expect(engine.startSpread(person, { ...order, stop: '48000' }, 'DE')).rejects.toThrow();
  await engine.tick();
  expect(send.mock.calls[0]?.[1].practiceSpreadStop).toMatchObject({
    first: true,
    key: 'spread-stop:' + id,
    total: a(order.totalQty),
    trigger: a('49000'),
  });
  await engine.changeSpread(person, { owner: order.owner, id, action: 'pause' });
  const monitored = venueClientOrderId(PRACTICE_VENUE_ID, 'spread-stop:' + id);
  expect((await read())?.monitoredStopId).toBe(monitored);
  expect((await restart().spreads({ ...person, userId: 'other' }, order.owner)).orders).toEqual([]);
  expect((await restart().spreads(person, 'another')).orders).toEqual([]);
  advance();
  await restart().tick();
  expect((await read())?.monitoredStopId).toBeNull();
  expect((await store.get(person.userId, id))?.status).toBe('cancelled');
  expect((await engine.spreads(person, order.owner)).orders[0]).toMatchObject({ stopEnded: true, stop: '49000' });
  expect(send).toHaveBeenCalledTimes(1);
});

it('only a matching close takes the spread back, including a paused one, once across restarts', async () => {
  const { engine, store, restart, advance, send } = desk();
  const id = await engine.startSpread(person, order, 'DE');
  await engine.tick();
  await engine.changeSpread(person, { owner: order.owner, id, action: 'pause' });
  const account = { venueId: PRACTICE_VENUE_ID, owner: order.owner, subAccount: null };
  const close = (override: Partial<Parameters<typeof engine.stopSpreads>[0]> = {}) =>
    engine.stopSpreads({ userId: person.userId, account, symbol: order.symbol, at: new Date(0), ...override });
  await close({ userId: 'elsewhere' });
  await close({ account: { ...account, owner: 'other' } });
  await close({ account: { ...account, subAccount: 'strategy' } });
  await close({ symbol: 'ETH-PERP' });
  await close({ at: new Date(-1) });
  expect((await store.get(person.userId, id))?.status).toBe('active');
  await close();
  await close();
  advance();
  await restart().tick();
  expect((await store.get(person.userId, id))?.status).toBe('cancelled');
  expect(send).toHaveBeenCalledTimes(1);
});
it('a freeze ends the schedule even if its key is later allowed again', async () => {
  const { engine, store, restart, advance, send } = desk();
  const id = await engine.startSpread(person, order, 'DE');
  await engine.tick();
  await engine.applySelfFreeze(person.userId);
  advance();
  await restart().tick();
  expect((await store.get(person.userId, id))?.status).toBe('cancelled');
  expect(send).toHaveBeenCalledTimes(1);
});
