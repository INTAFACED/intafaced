import { parseAmount as a } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import {
  VenueRefusalError,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
} from '@intafaced/venue-contracts';
import { describe, expect, it } from 'vitest';
import { AccountPace } from './account-pace.js';
import { InMemoryBalanceWatchStore } from './balance-watch-store.js';
import { VenueBalanceWatch } from './balance-watch.js';
import type { VenueFillNotice } from './fill-notices.js';
import { InMemoryUrgentNoticeStore } from './urgent-notice-store.js';
import { UrgentNoticeWatch } from './urgent-notice-watch.js';
import { requestLane } from './venue-lane.js';

const VENUE_ID = 'test-venue';
const START = Date.UTC(2027, 0, 2, 12, 0, 0);
const TICK_MS = 15_000;
const MINUTE = 60_000;
const ownerOf = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const userOf = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

/** People with one trade and a stop each, nobody on their desk, and both watches as they run: every 15 seconds, eight accounts a minute. */
function world({ people, handsOver = true, weighs = false }: { people: number; handsOver?: boolean; weighs?: boolean }) {
  let now = START;
  const clock = () => new Date(now);
  const asOf = <T>(value: T): AsOf<T> => ({ venueId: VENUE_ID, value, asOf: clock() });
  const accounts = Array.from({ length: people }, (_, i) => ({ userId: userOf(i + 1), owner: ownerOf(i + 1), subAccount: null }));
  const firedAt = new Map<string, number>();
  const seenAt = new Map<string, number>();
  const toldAt = new Map<string, number[]>();
  const looks: string[] = [];
  const spent: { at: number; weight: number; lane: string }[] = [];
  const state = { listedAfterMs: 0, orderListedAfterMs: 0, refused: 0 };
  // External: what Hyperliquid's allowance leaves our own jobs in a minute (`BOX_WEIGHT_BUDGET`): 100 for the looks at open trades, 300 for the rest.
  const spend = (weight: number) => {
    if (!weighs) return;
    const lane = requestLane() === 'watch' ? 'watch' : 'background';
    const used = () => spent.filter((one) => one.lane === lane && one.at > now - MINUTE).reduce((sum, one) => sum + one.weight, 0);
    const until = now + 8_000;
    while (used() + weight > (lane === 'watch' ? 100 : 300)) {
      if (now >= until) {
        state.refused += 1;
        throw new VenueRefusalError({ venueId: VENUE_ID, code: 'venue_down', detail: 'TEST: rate limit', retryAfterSeconds: 5 });
      }
      now += 500;
    }
    spent.push({ at: now, weight, lane });
  };
  const fired = (owner: string, after = 0) => firedAt.has(owner) && now >= firedAt.get(owner)! + after;
  const total = (owner: string) => (fired(owner) ? a('900') : a('1000'));
  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({ id: VENUE_ID, proofLevel: 'partner-sandbox' }),
    markets: async () =>
      asOf([partial<UserVenueMarket>({ symbol: 'BTC-PERP', kind: 'perpetual', tickSize: a('1'), priceSignificantFigures: 5 })]),
    positions: async ({ owner }) => {
      spend(2);
      if (fired(owner) && !seenAt.has(owner)) seenAt.set(owner, now);
      const open = partial<UserVenuePosition>({
        symbol: 'BTC-PERP',
        side: 'long',
        size: a('0.01'),
        entryPrice: a('50000'),
        markPrice: a('50000'),
        marginMode: 'cross',
        liquidationPrice: { known: true, value: a('10000') },
      });
      return asOf(fired(owner) ? [] : [open]);
    },
    openOrders: async () => {
      spend(20);
      const stop = partial<UserVenueOrder>({
        symbol: 'BTC-PERP',
        side: 'sell',
        status: 'open',
        amount: a('0.01'),
        filled: a('0'),
        remaining: a('0.01'),
        reduceOnly: true,
        trigger: { role: 'stop_loss', source: 'mark', price: a('48000'), state: 'waiting', triggeredAt: null, failure: null },
      });
      return asOf([stop]);
    },
    balanceGlance: async ({ owner }) => {
      spend(4);
      looks.push(owner);
      return asOf({ spot: [], perps: { asset: 'USDC-PERP', total: total(owner), settled: total(owner) } });
    },
    balances: async ({ owner }) => {
      spend(24);
      return asOf([{ asset: 'USDC-PERP', free: total(owner), locked: a('0'), total: total(owner) }]);
    },
    arrivals: async () => {
      spend(20);
      return asOf([]);
    },
    fills: async ({ owner }) => {
      spend(40);
      const fill: UserVenueFill = {
        fillId: `stop-of-${owner}`,
        venueClientOrderId: '0xaa',
        symbol: 'BTC-PERP',
        side: 'sell',
        price: a('47990'),
        amount: a('0.01'),
        role: 'taker',
        venueFee: a('0.2'),
        builderFee: a('0'),
        feeAsset: 'USDC',
        realisedPnl: a('-20'),
        filledAt: new Date(firedAt.get(owner) ?? 0),
        positionBefore: a('0.01'),
      };
      return asOf(fired(owner, state.listedAfterMs) ? [fill] : []);
    },
    orderHistory: async ({ owner }) => {
      spend(20);
      const at = new Date(firedAt.get(owner) ?? 0);
      const stop = partial<UserVenueOrderRecord>({
        placedAt: new Date(START),
        order: partial<UserVenueOrderRecord['order']>({
          venueOrderId: `order-of-${owner}`,
          venueClientOrderId: '0xaa',
          symbol: 'BTC-PERP',
          side: 'sell',
          trigger: { price: a('48000'), source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: at, failure: null },
        }),
      });
      return asOf(fired(owner, state.orderListedAfterMs) ? [stop] : []);
    },
  });
  const store = new InMemoryBalanceWatchStore();
  const urgentStore = new InMemoryUrgentNoticeStore();
  const notices: { userId: string; notice: VenueFillNotice }[] = [];
  const begin = () => {
    const balance = new VenueBalanceWatch({
      venue: async () => venue,
      accounts: async () => accounts,
      onDesk: { users: () => new Map(), accountsOf: async () => [] },
      store,
      pace: new AccountPace(8, clock),
      publish: async () => {},
      publishFill: async (userId, notice) => {
        notices.push({ userId, notice });
        toldAt.set(notice.owner, [...(toldAt.get(notice.owner) ?? []), now]);
        urgent.filled(notice);
      },
      now: clock,
    });
    const urgent = new UrgentNoticeWatch({
      venue: async () => venue,
      accounts: async () => accounts,
      orderedSince: async () => [],
      store: urgentStore,
      publish: async () => {},
      ...(handsOver ? { moved: (account: UserVenueAccount, at: Date) => store.moved(account, at) } : {}),
      now: clock,
      restPerMinute: 16,
    });
    return { balance, urgent };
  };
  let watches = begin();
  let next = START;
  return {
    notices,
    looks,
    state,
    store,
    accounts,
    fire: (n: number) => void firedAt.set(ownerOf(n), now),
    /** The service dies and starts again: what it had in memory is gone. */
    restart: () => void (watches = begin()),
    async run(minutes: number) {
      const end = now + minutes * MINUTE;
      for (next = Math.max(next, now); next < end; next += TICK_MS) {
        now = Math.max(now, next);
        await watches.urgent.tick();
        await watches.balance.tick();
      }
      now = Math.max(now, end);
    },
    /** In minutes, after the fill: when a look saw the trade gone, and when its person was told. */
    times: () =>
      [...firedAt].map(([owner, at]) => ({
        owner,
        seen: ((seenAt.get(owner) ?? Number.NaN) - at) / MINUTE,
        told: (toldAt.get(owner) ?? []).map((t) => (t - at) / MINUTE),
      })),
  };
}

describe('a stop that fired while the app is shut', () => {
  // Catches: 100 people are read in turn, eight a minute, and from the first again after every restart: a stop was told up to 24 minutes after it sold.
  it('is told within four minutes whoever it is, also when the service dies in between, and only once', async () => {
    const w = world({ people: 100 });
    await w.run(15);
    w.fire(99);
    await w.run(1);
    w.restart();
    await w.run(3);
    expect(w.times()[0]!.told).toHaveLength(1);
    await w.run(20);
    expect(w.notices).toHaveLength(1);
    expect(w.notices[0]).toMatchObject({ userId: userOf(99), notice: { owner: ownerOf(99), exit: { as: 'stop_loss', trigger: '48000' } } });
  });

  // Catches: the mark kept in memory: the look that saw the trade gone is written down, the service dies, and nobody remembers whom to tell.
  it('keeps who has to be looked at over a restart', async () => {
    const w = world({ people: 100 });
    await w.run(15);
    w.fire(99);
    w.state.listedAfterMs = Number.POSITIVE_INFINITY;
    for (let n = 0; n < 16 && (await w.store.waiting(VENUE_ID)).length === 0; n++) await w.run(0.25);
    expect(await w.store.waiting(VENUE_ID)).toMatchObject([{ owner: ownerOf(99) }]);
    w.restart();
    w.state.listedAfterMs = 0;
    await w.run(0.25);
    expect(w.notices).toMatchObject([{ userId: userOf(99), notice: { owner: ownerOf(99) } }]);
  });

  it('says nothing before the exchange lists the fill, and the kind of order it was', async () => {
    const w = world({ people: 10 });
    await w.run(3);
    w.fire(7);
    w.state.orderListedAfterMs = 50_000;
    await w.run(50 / 60);
    expect(w.notices).toEqual([]);
    await w.run(4);
    expect(w.notices).toMatchObject([{ notice: { owner: ownerOf(7), exit: { as: 'stop_loss' } } }]);
  });

  // Catches: a crash that fires half of all stops and leaves no look for anybody else.
  it('leaves one look in four to everybody else while many wait', async () => {
    const w = world({ people: 100 });
    await w.run(15);
    for (let n = 1; n <= 47; n++) w.fire(n * 2);
    w.looks.length = 0;
    await w.run(8);
    const quiet = w.looks.filter((owner) => Number(owner) % 2 === 1).length;
    expect(quiet).toBeGreaterThanOrEqual(6);
    await w.run(6);
    expect(w.times().map((one) => one.told.length)).toEqual(Array.from({ length: 47 }, () => 1));
  });
});
