import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenue, UserVenueOrder, UserVenuePosition } from '@intafaced/venue-contracts';
import { InMemoryUrgentNoticeStore } from './urgent-notice-store.js';
import { UrgentNoticeWatch, type AwayBrokenEvent, type UrgentNoticeEvent } from './urgent-notice-watch.js';
import { engineActor } from './protections.js';
import { isOwnPress, type UserVenueDoor } from './user-venue-door.js';
import { InMemoryWalkAwayStore } from './walk-away-store.js';
import { WalkAways } from './walk-away.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const WALLET = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const VENUE = 'hyperliquid';
const as = (userId: string) => partial<Principal>({ userId });

const trade = (size: string, over: Partial<UserVenuePosition> = {}): UserVenuePosition => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: parseAmount(size),
  entryPrice: parseAmount('50000'),
  markPrice: parseAmount('50000'),
  unrealisedPnl: parseAmount('0'),
  marginMode: 'cross',
  margin: parseAmount('500'),
  leverageBps: 20_000,
  // Far away, so that the urgent notices of their own have nothing to say about a trade without a stop.
  liquidationPrice: { known: true, value: parseAmount('10000') },
  ...over,
});
const stop = (size: string, price = '48000', over: Partial<UserVenueOrder> = {}): UserVenueOrder => ({
  venueOrderId: `stop-${price}`,
  venueClientOrderId: null,
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'market',
  timeInForce: 'GTC',
  price: parseAmount(price),
  amount: parseAmount(size),
  filled: parseAmount('0'),
  remaining: parseAmount(size),
  averagePrice: null,
  status: 'open',
  locked: parseAmount('0'),
  lockedAsset: 'USDC',
  reduceOnly: true,
  trigger: { role: 'stop_loss', source: 'mark', price: parseAmount(price), state: 'waiting', triggeredAt: null, failure: null },
  ...over,
});
const eth: Partial<UserVenuePosition> = {
  symbol: 'ETH-PERP',
  entryPrice: parseAmount('3000'),
  markPrice: parseAmount('3000'),
  liquidationPrice: { known: true, value: parseAmount('500') },
};

function desk(positions: UserVenuePosition[], orders: UserVenueOrder[]) {
  const at = {
    now: Date.UTC(2027, 0, 2, 12),
    positions,
    orders,
    /** What the exchange shows from the next read of the trades on. */ next: null as UserVenuePosition[] | null,
    crash: false,
  };
  const broken: AwayBrokenEvent[] = [];
  const urgent: UrgentNoticeEvent[] = [];
  const read = <T>(value: T) => ({ venueId: VENUE, asOf: new Date(at.now), value });
  const whose = (owner: string) => owner.toLowerCase() === WALLET;
  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({ id: VENUE, proofLevel: 'partner-sandbox' }),
    positions: async (a) => {
      const now = read(whose(a.owner) ? at.positions : []);
      if (at.next) [at.positions, at.next] = [at.next, null];
      return now;
    },
    openOrders: async (a) => read(whose(a.owner) ? at.orders : []),
  });
  const store = new InMemoryWalkAwayStore();
  const accounts = [
    { userId: ALICE, owner: WALLET, subAccount: null },
    { userId: BOB, owner: OTHER, subAccount: null },
  ];
  const walkAways = new WalkAways({
    door: partial<UserVenueDoor>({
      venue: async () => venue,
      account: async (owner: string) => ({ venueId: VENUE, owner: owner.toLowerCase(), subAccount: null }),
    }),
    store,
    signed: { ownerSignedAccounts: async (userId) => accounts.filter((one) => one.userId === userId) },
    now: () => new Date(at.now),
  });
  const watch = new UrgentNoticeWatch({
    venue: async () => venue,
    accounts: async () => accounts,
    orderedSince: async () => [],
    store: new InMemoryUrgentNoticeStore(),
    publish: async (one) => void urgent.push(one),
    away: {
      store: {
        away: (venueId) => store.away(venueId),
        over: async (who, until) => {
          if (at.crash) throw new Error('TEST the process died here');
          await store.over(who, until);
        },
      },
      broken: async (one) => void broken.push(one),
    },
    now: () => new Date(at.now),
  });
  const pass = async (minutes = 6) => {
    for (let i = 0; i < minutes; i++) {
      at.now += 60_000;
      await watch.tick();
    }
  };
  return { at, store, walkAways, broken, urgent, pass, leave: () => walkAways.start(as(ALICE), { owner: WALLET }) };
}

describe('walking away', () => {
  // Catches: a promise to speak up where nothing is covered to begin with, and somebody who has another person's account watched.
  it('is kept only for their own account, and only while a stop covers every trade whole', async () => {
    const d = desk([trade('0.1')], [stop('0.06')]);
    expect(await d.leave()).toEqual({ state: 'not_covered', since: null });
    d.at.orders = [stop('0.1')];
    expect(await d.walkAways.start(as(BOB), { owner: WALLET })).toEqual({ state: 'not_linked', since: null });
    expect(await d.store.away(VENUE)).toEqual([]);
    expect(await d.leave()).toMatchObject({ state: 'watching' });
    expect(await d.store.away(VENUE)).toMatchObject([{ userId: ALICE, owner: WALLET, worst: parseAmount('200') }]);
  });

  // Catches: a phone that rings at night for what is fine.
  it('says nothing while the price moves, a target fills, a stop locks in more or a stop closes its trade', async () => {
    const d = desk([trade('0.1'), trade('1', eth)], [stop('0.1'), stop('1', '2900', { symbol: 'ETH-PERP' })]);
    await d.leave();
    await d.pass();
    d.at.positions = [trade('0.1', { markPrice: parseAmount('48100') }), trade('1', eth)];
    await d.pass();
    d.at.positions = [trade('0.05'), trade('1', eth)];
    d.at.orders = [stop('0.05', '49000'), stop('1', '2900', { symbol: 'ETH-PERP' })];
    await d.pass();
    d.at.positions = [trade('0.05')];
    d.at.orders = [stop('0.05', '49000')];
    await d.pass();
    d.at.positions = [];
    d.at.orders = [];
    await d.pass();
    expect(d.broken).toEqual([]);
  });

  it.each([
    ['a stop that is gone', [trade('0.1')], [], { what: 'stop_gone', coin: 'BTC', coveredShare: null }],
    ['a stop that is smaller now', [trade('0.1')], [stop('0.04')], { what: 'stop_gone', coveredShare: '40%' }],
    ['a fill that opened a trade', [trade('0.1'), trade('1', eth)], [stop('0.1')], { what: 'opened', coin: 'ETH', coveredShare: null }],
    ['a fill that made one larger', [trade('0.2')], [stop('0.1')], { what: 'opened', coveredShare: '50%' }],
    ['a stop that is further away', [trade('0.1')], [stop('0.1', '47000')], { what: 'larger', more: '100.00' }],
    ['a trade that grew under its stop', [trade('0.2')], [stop('0.2')], { what: 'larger', more: '200.00' }],
    [
      'two at once',
      [trade('0.1'), trade('1', eth)],
      [stop('0.04')],
      { what: 'several', coveredShare: null, symbols: ['BTC-PERP', 'ETH-PERP'] },
    ],
  ] as const)('tells them once of %s, and nobody else', async (_what, positions, orders, says) => {
    const d = desk([trade('0.1')], [stop('0.1')]);
    await d.leave();
    await d.pass();
    d.at.positions = [...positions];
    d.at.orders = [...orders];
    await d.pass(20);
    expect(d.broken).toHaveLength(1);
    expect(d.broken[0]).toMatchObject({ userId: ALICE, ...says });
    // The same trade isn't told again in the words of another notice.
    expect(d.urgent).toEqual([]);
    expect(await d.store.away(VENUE)).toEqual([]);
  });

  // Catches: a stop that fired into an empty book, with the rest of the trade open all night, and an alarm for one that is just doing its work.
  it('gives a stop that fired a minute to close its trade, and says so when it couldn’t', async () => {
    const at48 = stop('0.06').trigger!;
    const fired = stop('0.06', '48000', { status: 'partially_filled', trigger: { ...at48, state: 'triggered' } });
    const d = desk([trade('0.1')], [stop('0.1')]);
    await d.leave();
    await d.pass();
    d.at.positions = [trade('0.06')];
    d.at.orders = [fired];
    await d.pass(1);
    expect(d.broken).toEqual([]);
    await d.pass(6);
    expect(d.broken).toMatchObject([{ what: 'stuck', coin: 'BTC' }]);

    const good = desk([trade('0.1')], [stop('0.1')]);
    await good.leave();
    await good.pass();
    good.at.positions = [trade('0.06')];
    good.at.orders = [fired];
    await good.pass(1);
    good.at.positions = [];
    good.at.orders = [];
    await good.pass(20);
    expect(good.broken).toEqual([]);
  });

  // Catches: "your stop is gone" for a stop that did its work between the two reads.
  it('looks twice before it speaks', async () => {
    const d = desk([trade('0.1')], [stop('0.1')]);
    await d.leave();
    await d.pass();
    d.at.orders = [];
    d.at.next = [];
    await d.pass(20);
    expect(d.broken).toEqual([]);
  });

  // Catches: a process that dies after it told them, and one that forgets to.
  it('says it again under the same name when it dies before it has written that down', async () => {
    const d = desk([trade('0.1')], [stop('0.1')]);
    await d.leave();
    d.at.orders = [];
    d.at.crash = true;
    await d.pass(8);
    d.at.crash = false;
    await d.pass(20);
    expect(d.broken.length).toBeGreaterThan(1);
    expect(new Set(d.broken.map((one) => one.noticeKey)).size).toBe(1);
    expect(await d.store.away(VENUE)).toEqual([]);
  });

  // Catches: a coin stop of ours that sells at night, or an idea that trades by itself, taken for the person who came back: then nobody watches any more.
  it('takes only their own press for their return', () => {
    const person = { ...engineActor(ALICE, 'none'), sid: '33333333-3333-4333-8333-333333333333' };
    expect(isOwnPress(person)).toBe(true);
    expect(isOwnPress(engineActor(ALICE, 'none'))).toBe(false);
    expect(isOwnPress(engineActor(ALICE, 'none'), { inFreeze: async () => true })).toBe(false);
    for (const caller of [{ protectionEngine: true }, { liveRun: true }, { agentAccount: true }])
      expect(isOwnPress(person, caller)).toBe(false);
  });

  // Catches: a message about a trade they just changed themselves, and a word of their return that arrives late and ends the next walk away.
  it('is over once they are back, and a later one is another one', async () => {
    const d = desk([trade('0.1')], [stop('0.1')]);
    const who = { userId: ALICE, venueId: VENUE, owner: WALLET, subAccount: null };
    await d.leave();
    const back = new Date(d.at.now + 30_000);
    await d.store.over(who, back);
    d.at.orders = [];
    await d.pass(20);
    expect(d.broken).toEqual([]);
    d.at.orders = [stop('0.1')];
    await d.leave();
    await d.store.over(who, back);
    expect(await d.store.away(VENUE)).toHaveLength(1);
  });
});
