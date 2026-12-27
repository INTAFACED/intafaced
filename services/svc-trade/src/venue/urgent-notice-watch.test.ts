import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenue, UserVenueAccount, UserVenueOrder, UserVenuePosition, VenueCandle } from '@intafaced/venue-contracts';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryUrgentNoticeStore } from './urgent-notice-store.js';
import {
  ACTIVE_POS_AGAIN_MS,
  ORDERS_AGAIN_MS,
  REST_AGAIN_MS,
  UrgentNoticeWatch,
  WORST_DAY_ERROR_RETRY_MS,
  type UrgentNoticeEvent,
} from './urgent-notice-watch.js';
import { requestLane } from './venue-lane.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const WALLET_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WALLET_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const VENUE_ID = 'hyperliquid';
const START = Date.UTC(2026, 11, 26, 12, 0, 0);
const DAY_MS = 86_400_000;

function makePosition(over: Partial<UserVenuePosition> = {}): UserVenuePosition {
  return {
    symbol: 'BTC-PERP',
    side: 'long',
    size: parseAmount('0.0652'),
    entryPrice: parseAmount('50000'),
    markPrice: parseAmount('50000'),
    unrealisedPnl: parseAmount('0'),
    marginMode: 'cross',
    margin: parseAmount('326'),
    leverageBps: 100_000,
    // 16% away from $50,000 mark: BTC's 21.07% worst day reaches liquidation (`no_stop_prod_wd_liq`).
    liquidationPrice: { known: true, value: parseAmount('42000') },
    ...over,
  };
}

function makeStop(over: Partial<UserVenueOrder> = {}): UserVenueOrder {
  return {
    venueOrderId: 'stop-1',
    venueClientOrderId: 'stop-cloid-1',
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'market',
    timeInForce: 'GTC',
    price: parseAmount('48000'),
    amount: parseAmount('0.0652'),
    filled: parseAmount('0'),
    remaining: parseAmount('0.0652'),
    averagePrice: null,
    status: 'open',
    locked: parseAmount('0'),
    lockedAsset: 'USDC',
    reduceOnly: true,
    trigger: { role: 'stop_loss', source: 'mark', price: parseAmount('48000'), state: 'waiting', triggeredAt: null, failure: null },
    ...over,
  };
}

function dailyCandles(nowMs: number): VenueCandle[] {
  return Array.from({ length: 14 }, (_, i) => ({
    openAt: new Date(nowMs - (14 - i) * DAY_MS),
    openPrice: parseAmount(i === 5 ? '100000' : '50000'),
    highPrice: parseAmount(i === 5 ? '100000' : '50500'),
    lowPrice: parseAmount(i === 5 ? '78930' : '49500'),
    closePrice: parseAmount('50000'),
    baseVolume: parseAmount('1000'),
  }));
}

function makeHarness(state: {
  positions: Record<string, UserVenuePosition[]>;
  orders: Record<string, UserVenueOrder[]>;
  equity?: Record<string, string>;
  accounts?: Array<{ userId: string; owner: string; subAccount: string | null }>;
  ordered?: Array<{ owner: string; subAccount: string | null; at: Date }>;
  failCandlesTimes?: number;
  failSummary?: boolean;
}) {
  let nowMs = START;
  let candleFailuresLeft = state.failCandlesTimes ?? 0;
  const calls = { positions: 0, openOrders: 0, accountSummary: 0, candles: 0 };
  const candleLanes: Array<string | null> = [];
  const published: UrgentNoticeEvent[] = [];
  const store = new InMemoryUrgentNoticeStore();

  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({ id: VENUE_ID, proofLevel: 'partner-sandbox' }),
    positions: vi.fn(async (a: UserVenueAccount) => {
      calls.positions++;
      return { venueId: VENUE_ID, asOf: new Date(nowMs), value: state.positions[a.owner.toLowerCase()] ?? [] };
    }),
    openOrders: vi.fn(async (a: UserVenueAccount) => {
      calls.openOrders++;
      return { venueId: VENUE_ID, asOf: new Date(nowMs), value: state.orders[a.owner.toLowerCase()] ?? [] };
    }),
    accountSummary: vi.fn(async (a: UserVenueAccount) => {
      calls.accountSummary++;
      if (state.failSummary) throw new Error('TEST the exchange did not answer');
      const eq = state.equity?.[a.owner.toLowerCase()] ?? '10000';
      return {
        venueId: VENUE_ID,
        asOf: new Date(nowMs),
        value: {
          asset: 'USDC',
          equity: parseAmount(eq),
          free: parseAmount(eq),
          withdrawable: parseAmount(eq),
          usedMargin: parseAmount('326'),
          maintenanceMargin: parseAmount('100'),
          marginRatio: { known: false as const },
          whole: { known: true as const, value: parseAmount(eq) },
        },
      };
    }),
    candles: async () => {
      calls.candles++;
      candleLanes.push(requestLane());
      if (candleFailuresLeft > 0) {
        candleFailuresLeft--;
        throw new Error('The real market’s history is on its way.');
      }
      return { venueId: VENUE_ID, asOf: new Date(nowMs), value: dailyCandles(nowMs) };
    },
  });

  let failNextPublish = false;
  const watch = new UrgentNoticeWatch({
    venue: async () => venue,
    accounts: async () =>
      (state.accounts ?? [{ userId: ALICE, owner: WALLET_A, subAccount: null }]).map((a) => ({
        venueId: VENUE_ID,
        ...a,
      })),
    orderedSince: async () => (state.ordered ?? []).map((o) => ({ venueId: VENUE_ID, ...o })),
    store,
    publish: async (notice) => {
      if (failNextPublish) {
        failNextPublish = false;
        throw new Error('nats down');
      }
      published.push(notice);
    },
    now: () => new Date(nowMs),
  });

  return {
    watch,
    calls,
    candleLanes,
    published,
    store,
    advance: (ms: number) => {
      nowMs += ms;
    },
    failNextPublish: () => {
      failNextPublish = true;
    },
  };
}

describe('UrgentNoticeWatch', () => {
  it('fires once per unprotected trade using past-year worst day, stays silent on repeat ticks, and rearms only after a valid stop is added', async () => {
    const state = {
      positions: { [WALLET_A]: [makePosition()] },
      orders: { [WALLET_A]: [] as UserVenueOrder[] },
    };
    const h = makeHarness(state);

    // First tick: detects bare BTC long and publishes exact $687 worst-day notice.
    await h.watch.tick();
    expect(h.published).toHaveLength(1);
    expect(h.published[0]).toMatchObject({
      alertKey: `urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:unprotected:0`,
      userId: ALICE,
      symbol: 'BTC-PERP',
      coin: 'BTC',
      danger: 'no_stop',
      cost: '687',
      costIsMost: false,
      basis: 'worst_day',
    });

    // Advance 3 min: rechecks positions (weight 2) WITHOUT re-calling openOrders (weight 20) or candles, publishes nothing.
    const ordersBefore = h.calls.openOrders;
    const candlesBefore = h.calls.candles;
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(1);
    expect(h.calls.openOrders).toBe(ordersBefore);
    expect(h.calls.candles).toBe(candlesBefore);

    // User adds a valid full stop and fills/updates; after ORDERS_AGAIN_MS, unprotected rearms without firing.
    state.orders[WALLET_A] = [makeStop()];
    h.advance(ORDERS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(1);

    // Stop is later cancelled externally; after periodic sweep, fires again with crossing = 1.
    state.orders[WALLET_A] = [];
    h.advance(ORDERS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(2);
    expect(h.published[1]?.alertKey).toBe(`urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:unprotected:1`);
  });

  // Catches: a loss of $687 sent to somebody whose account holds $300, because the read of what it holds failed.
  it('sends no loss for a trade on shared money that nobody could read, and still says that it has no stop', async () => {
    const bare = {
      positions: { [WALLET_A]: [makePosition()] },
      orders: { [WALLET_A]: [] as UserVenueOrder[] },
      equity: { [WALLET_A]: '300' },
    };
    const read = makeHarness(bare);
    await read.watch.tick();
    expect(read.published).toEqual([expect.objectContaining({ danger: 'no_stop', cost: '300', basis: 'worst_day' })]);
    const unread = makeHarness({ ...bare, failSummary: true });
    await unread.watch.tick();
    expect(unread.published).toEqual([expect.objectContaining({ danger: 'no_stop', cost: null, basis: 'unread' })]);
  });

  it('stays completely quiet for a bare trade whose worst day this year would not force-close it', async () => {
    const state = {
      // Liquidation 24% away vs 21.07% worst day -> survives -> watcher must publish 0 notices.
      positions: { [WALLET_A]: [makePosition({ liquidationPrice: { known: true, value: parseAmount('38000') } })] },
      orders: { [WALLET_A]: [] as UserVenueOrder[] },
    };
    const h = makeHarness(state);
    await h.watch.tick();
    expect(h.published).toHaveLength(0);
  });

  it('fires forced_close with hysteresis (rearms only at >= 15%) and prioritizes forced_close over unprotected on the same trade', async () => {
    // Bare BTC position 4.2% from liquidation
    const state = {
      positions: { [WALLET_A]: [makePosition({ liquidationPrice: { known: true, value: parseAmount('47900') } })] },
      orders: { [WALLET_A]: [] as UserVenueOrder[] },
    };
    const h = makeHarness(state);

    await h.watch.tick();
    expect(h.published).toHaveLength(1);
    expect(h.published[0]).toMatchObject({
      alertKey: `urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:forced_close:0`,
      danger: 'forced_close',
      distancePct: '4.2',
      basis: 'liquidation',
    });

    // Bounces to 12% away (below 15% rearm hysteresis) -> forced_close stays disarmed; bare stop still unprotected so unprotected fires once.
    state.positions[WALLET_A] = [makePosition({ liquidationPrice: { known: true, value: parseAmount('44000') } })];
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    // Note: orders wasn't due yet, so no new forced_close either.
    expect(h.published).toHaveLength(1);

    // Drops back to 6% away -> still disarmed because it never reached >= 15%! No double spam!
    state.positions[WALLET_A] = [makePosition({ liquidationPrice: { known: true, value: parseAmount('47000') } })];
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(1);

    // Recovers to 20% away -> forced_close rearms cleanly.
    state.positions[WALLET_A] = [makePosition({ liquidationPrice: { known: true, value: parseAmount('40000') } })];
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();

    // Drops to 5% again -> fires forced_close crossing 1.
    state.positions[WALLET_A] = [makePosition({ liquidationPrice: { known: true, value: parseAmount('47500') } })];
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(2);
    expect(h.published[1]?.alertKey).toBe(`urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:forced_close:1`);
  });

  it('strictly isolates users (Alice trades never alert Bob) and replays the exact same alertKey after a publish failure', async () => {
    const state = {
      accounts: [
        { userId: ALICE, owner: WALLET_A, subAccount: null },
        { userId: BOB, owner: WALLET_B, subAccount: null },
      ],
      positions: {
        [WALLET_A]: [makePosition()],
        [WALLET_B]: [],
      },
      orders: { [WALLET_A]: [], [WALLET_B]: [] },
    };
    const h = makeHarness(state);

    // Simulate crash during publish: mark stays armed so next tick replays the exact same crossing 0 key.
    h.failNextPublish();
    await h.watch.tick();
    expect(h.published).toHaveLength(0);

    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    h.watch.filled({ venueId: VENUE_ID, owner: WALLET_A, subAccount: null });
    await h.watch.tick();
    expect(h.published).toHaveLength(1);
    expect(h.published[0]?.userId).toBe(ALICE);
    expect(h.published[0]?.alertKey).toBe(`urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:unprotected:0`);
    expect(h.published.every((p) => p.userId === ALICE)).toBe(true);
  });

  it('spends zero openOrders/accountSummary/candles weight on idle accounts and caches daily candles across accounts', async () => {
    const state: {
      accounts: Array<{ userId: string; owner: string; subAccount: string | null }>;
      positions: Record<string, UserVenuePosition[]>;
      orders: Record<string, UserVenueOrder[]>;
    } = {
      accounts: [
        { userId: ALICE, owner: WALLET_A, subAccount: null },
        { userId: BOB, owner: WALLET_B, subAccount: null },
      ],
      positions: {
        [WALLET_A]: [],
        [WALLET_B]: [],
      },
      orders: { [WALLET_A]: [], [WALLET_B]: [] },
    };
    const h = makeHarness(state);

    // Idle accounts: 1 positions read each, 0 openOrders, 0 accountSummary, 0 candles.
    await h.watch.tick();
    expect(h.calls).toEqual({ positions: 2, openOrders: 0, accountSummary: 0, candles: 0 });

    // Immediate next tick: nothing due until REST_AGAIN_MS (60 min).
    h.advance(10 * 60_000);
    await h.watch.tick();
    expect(h.calls.positions).toBe(2);

    // Both Alice and Bob open unprotected BTC trades and trigger filled() -> candles fetched ONLY ONCE (shared across both!).
    state.positions[WALLET_A] = [makePosition()];
    state.positions[WALLET_B] = [makePosition()];
    h.watch.filled({ venueId: VENUE_ID, owner: WALLET_A, subAccount: null });
    h.watch.filled({ venueId: VENUE_ID, owner: WALLET_B, subAccount: null });
    h.advance(1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(2);
    expect(h.calls.candles).toBe(1);

    // Idle cadence resumes cleanly after REST_AGAIN_MS once closed.
    state.positions[WALLET_A] = [];
    state.positions[WALLET_B] = [];
    h.advance(REST_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.calls.candles).toBe(1);
  });

  // Catches: idle-lane discovery calling /candles outside the watch lane (stalling in the background queue)
  // and a transient candle read error poisoning the 10-minute worst-day cache + sealing ordersReadAt for 30 min.
  it('reads daily candles in the watch lane and recovers quickly after a transient candle read error', async () => {
    const state = {
      // 16% away from liquidation: suppressed by 10% fallback when candles fail, alerted by 21.07% worst day once recovered.
      positions: { [WALLET_A]: [makePosition()] },
      orders: { [WALLET_A]: [] as UserVenueOrder[] },
      failCandlesTimes: 1,
    };
    const h = makeHarness(state);

    // Tick 1 (idle discovery): candles still run inside watch lane, fail transiently, and suppress the 16%-away trade for now.
    await h.watch.tick();
    expect(h.candleLanes).toEqual(['watch']);
    expect(h.published).toHaveLength(0);

    // Within WORST_DAY_ERROR_RETRY_MS, negative cache stays quiet (no hammering).
    h.advance(WORST_DAY_ERROR_RETRY_MS - 5_000);
    h.watch.filled({ venueId: VENUE_ID, owner: WALLET_A, subAccount: null });
    await h.watch.tick();
    expect(h.calls.candles).toBe(1);
    expect(h.published).toHaveLength(0);

    // After ACTIVE_POS_AGAIN_MS (3 min, well before 10 min and 30 min): candles retry in watch lane, succeed,
    // and the unchanged open position is re-evaluated (ordersReadAt was not sealed) and publishes immediately!
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.calls.candles).toBe(2);
    expect(h.candleLanes).toEqual(['watch', 'watch']);
    expect(h.published).toHaveLength(1);
    expect(h.published[0]).toMatchObject({
      alertKey: `urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:unprotected:0`,
      danger: 'no_stop',
      cost: '687',
      costIsMost: false,
      basis: 'worst_day',
    });
  });
});
