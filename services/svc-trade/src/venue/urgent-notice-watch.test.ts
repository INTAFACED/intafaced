import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type {
  UserVenue,
  UserVenueAccount,
  UserVenueLoan,
  UserVenueMarket,
  UserVenueOrder,
  UserVenueOwnMove,
  UserVenuePosition,
  VenueCandle,
} from '@intafaced/venue-contracts';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryUrgentNoticeStore } from './urgent-notice-store.js';
import {
  ACTIVE_POS_AGAIN_MS,
  NEAR_POS_AGAIN_MS,
  ordersAgainMs,
  REST_AGAIN_MS,
  UrgentNoticeWatch,
  WORST_DAY_ERROR_RETRY_MS,
  type LoanNearEvent,
  type LoanSoldEvent,
  type UnwatchedEvent,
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

/** BTC behind a debt. `fall`: how far it has to fall until the exchange sells of it. Null: its price isn't known. */
function makeLoan(fall: string | null, owed = '596.58', changes = 1): UserVenueLoan {
  return partial<UserVenueLoan>({
    asset: 'USDC',
    owed: parseAmount(owed),
    changes,
    coins: [
      partial<UserVenueLoan['coins'][number]>({ asset: 'BTC', pledged: parseAmount('0.05') }),
      partial<UserVenueLoan['coins'][number]>({ asset: 'HYPE', pledged: parseAmount('0') }),
    ],
    sells: owed === '0' ? null : { fall: fall === null ? null : parseAmount(fall), price: parseAmount('15908.266666666666666667') },
  });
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

const listed = (lists: Record<string, string>) =>
  Object.entries(lists).map(([dex, equity]) => ({ dex, asset: 'USDC', equity: parseAmount(equity), usedMargin: parseAmount('0') }));

function makeHarness(state: {
  positions: Record<string, UserVenuePosition[]>;
  orders: Record<string, UserVenueOrder[]>;
  equity?: Record<string, string>;
  /** Where each list of markets has money of its own: what lies in the ones beside the exchange's. Null: it couldn't be read. */
  lists?: Record<string, string> | null;
  /** The coin that lies in the separate lists. Null: the exchange doesn't say. */
  coin?: string | null;
  practice?: true;
  market?: UserVenueMarket;
  accounts?: Array<{ userId: string; owner: string; subAccount: string | null }>;
  ordered?: Array<{ owner: string; subAccount: string | null; at: Date }>;
  failCandlesTimes?: number;
  failSummary?: boolean;
  failPositions?: boolean;
  failLoanNotice?: boolean;
  failLoans?: boolean;
  /** How old the list of orders is that the exchange's server gives. */
  ordersOldMs?: number;
  moves?: Record<string, UserVenueOwnMove[]>;
  failSoldNotice?: boolean;
  /** What is owed on coins. Left out: this exchange lends nothing. */
  loans?: Record<string, UserVenueLoan>;
}) {
  let nowMs = START;
  let candleFailuresLeft = state.failCandlesTimes ?? 0;
  const calls = { positions: 0, openOrders: 0, accountSummary: 0, candles: 0 };
  const candleLanes: Array<string | null> = [];
  const published: UrgentNoticeEvent[] = [];
  const unwatched: UnwatchedEvent[] = [];
  const loans: LoanNearEvent[] = [];
  const loanKeys: string[] = [];
  const sold: LoanSoldEvent[] = [];
  const soldKeys: string[] = [];
  const store = new InMemoryUrgentNoticeStore();

  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({
      id: VENUE_ID,
      ...(state.practice ? { proofLevel: 'simulator', practice: true } : { proofLevel: 'partner-sandbox' }),
    }),
    positions: vi.fn(async (a: UserVenueAccount) => {
      calls.positions++;
      if (state.failPositions) throw new Error('TEST the exchange did not answer');
      return { venueId: VENUE_ID, asOf: new Date(nowMs), value: state.positions[a.owner.toLowerCase()] ?? [] };
    }),
    ...(state.loans
      ? {
          loan: async (a: UserVenueAccount) => {
            if (state.failLoans) throw new Error('TEST the loan did not answer');
            return { venueId: VENUE_ID, asOf: new Date(nowMs), value: state.loans?.[a.owner.toLowerCase()] ?? makeLoan(null, '0') };
          },
        }
      : {}),
    ownMoves: vi.fn(async (a: UserVenueAccount) => ({
      venueId: VENUE_ID,
      asOf: new Date(nowMs),
      value: state.moves?.[a.owner.toLowerCase()] ?? [],
    })),
    markets: async () => ({
      venueId: VENUE_ID,
      asOf: new Date(nowMs),
      value: state.market
        ? [state.market]
        : ['xyz:BTC-PERP'].map((symbol) => {
            const rule = { name: 'xyz margin', collateralAsset: state.coin ?? 'USDC', marginMode: 'cross' } as const;
            return partial<UserVenueMarket>({
              symbol,
              marginAccount: state.coin === null ? { known: false } : { known: true, value: rule },
            });
          }),
    }),
    openOrders: vi.fn(async (a: UserVenueAccount) => {
      calls.openOrders++;
      return { venueId: VENUE_ID, asOf: new Date(nowMs - (state.ordersOldMs ?? 0)), value: state.orders[a.owner.toLowerCase()] ?? [] };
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
          ...(state.lists === undefined
            ? { whole: { known: true as const, value: parseAmount(eq) } }
            : { dexEquity: state.lists === null ? { known: false as const } : { known: true as const, value: listed(state.lists) } }),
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
    unwatched: async (notice) => void unwatched.push(notice),
    loanNear: async (notice) => {
      loanKeys.push(notice.noticeKey);
      if (state.failLoanNotice) throw new Error('TEST nothing takes it');
      loans.push(notice);
    },
    loanSold: async (notice) => {
      soldKeys.push(notice.noticeKey);
      if (state.failSoldNotice) throw new Error('TEST nothing takes it');
      sold.push(notice);
    },
    now: () => new Date(nowMs),
  });

  return {
    loans,
    loanKeys,
    sold,
    soldKeys,
    now: () => new Date(nowMs),
    unwatched,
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

describe('an account that nobody can read', () => {
  // Catches: a log line on our side, and somebody asleep who thinks that we watch.
  it('is told once after a quarter of an hour, and again only after a look worked and the exchange failed for long once more', async () => {
    const state = { positions: { [WALLET_A]: [makePosition()] }, orders: { [WALLET_A]: [makeStop()] }, failPositions: false };
    const h = makeHarness(state);
    const go = async (minutes: number) => {
      for (let i = 0; i < minutes; i++) {
        h.advance(60_000);
        await h.watch.tick();
      }
      return h.unwatched.map((one) => one.minutes);
    };
    await h.watch.tick();
    state.failPositions = true;
    expect(await go(14)).toEqual([]);
    expect(await go(60)).toEqual([15]);
    expect(h.unwatched[0]).toMatchObject({ userId: ALICE, since: new Date(START).toISOString() });
    state.failPositions = false;
    await go(5);
    state.failPositions = true;
    expect(await go(40)).toHaveLength(1);
    state.failPositions = false;
    await go(150);
    state.failPositions = true;
    expect(await go(30)).toHaveLength(2);
    expect(new Set(h.unwatched.map((one) => one.noticeKey)).size).toBe(2);
    expect(h.published).toEqual([]);
  });
});

describe('a forced close that gets nearer', () => {
  const away = (pct: string) => makePosition({ liquidationPrice: { known: true, value: parseAmount(pct) } });
  // Catches: one warning at 9%, and silence all the way down to 1%.
  it('rings again under 5% and under 2%, each once, and starts anew after it was safe', async () => {
    const state = { positions: { [WALLET_A]: [away('46000')] }, orders: { [WALLET_A]: [makeStop({ price: parseAmount('49900') })] } };
    const h = makeHarness(state);
    const at = async (price: string) => {
      state.positions[WALLET_A] = [away(price)];
      h.advance(NEAR_POS_AGAIN_MS + 1_000);
      const before = h.published.length;
      await h.watch.tick();
      return h.published.slice(before).map((one) => [one.distancePct, one.worse]);
    };
    await h.watch.tick();
    expect(h.published.map((one) => [one.distancePct, one.worse])).toEqual([['8', undefined]]);
    expect(await at('46500')).toEqual([]);
    expect(await at('47600')).toEqual([['4.8', 2]]);
    // Back over 5% and under it again is the same way down.
    expect(await at('46500')).toEqual([]);
    expect(await at('47600')).toEqual([]);
    expect(await at('49200')).toEqual([['1.6', 3]]);
    expect(await at('49500')).toEqual([]);
    expect(new Set(h.published.map((one) => one.alertKey)).size).toBe(3);

    expect(await at('42000')).toEqual([]);
    h.advance(ACTIVE_POS_AGAIN_MS);
    // It is this near at once: one message, and the first of its kind.
    expect(await at('48000')).toEqual([['4', undefined]]);
    expect(new Set(h.published.map((one) => one.alertKey)).size).toBe(4);
  });

  // Catches: somebody else told that a trade gets nearer to its forced close, or that an account can't be read: both say that the other one has a trade.
  it('tells nobody but the owner of the trade, at every step and when the exchange fails', async () => {
    const owners = [
      { userId: ALICE, owner: WALLET_A, subAccount: null },
      { userId: BOB, owner: WALLET_B, subAccount: null },
    ];
    const state = {
      accounts: owners,
      positions: { [WALLET_A]: [away('46000')], [WALLET_B]: [] as UserVenuePosition[] },
      orders: { [WALLET_A]: [makeStop({ price: parseAmount('49900') })], [WALLET_B]: [] },
      failPositions: false,
    };
    const h = makeHarness(state);
    await h.watch.tick();
    for (const price of ['47600', '49200']) {
      state.positions[WALLET_A] = [away(price)];
      h.advance(NEAR_POS_AGAIN_MS + 1_000);
      await h.watch.tick();
    }
    state.failPositions = true;
    for (let i = 0; i < 20; i++) {
      h.advance(60_000);
      await h.watch.tick();
    }
    expect(h.published.map((one) => [one.userId, one.worse])).toEqual([
      [ALICE, undefined],
      [ALICE, 2],
      [ALICE, 3],
    ]);
    expect(h.unwatched.map((one) => one.userId)).toEqual([ALICE]);
  });

  it('looks for a cancelled stop sooner the fewer accounts are open, and never asks more than the exchange allows', () => {
    expect([1, 15, 30, 90, 1_000].map((open) => ordersAgainMs(open) / 60_000)).toEqual([5, 5, 10, 30, 30]);
  });
});

describe('a loan on coins', () => {
  const owing = () => {
    const state = {
      positions: {},
      orders: {},
      loans: { [WALLET_A]: makeLoan('0.5') } as Record<string, UserVenueLoan>,
      failPositions: false,
      failLoanNotice: false,
    };
    const h = makeHarness(state);
    const at = async (fall: string | null, owed?: string, changes?: number) => {
      state.loans[WALLET_A] = makeLoan(fall, owed, changes);
      h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
      const before = h.loans.length;
      await h.watch.tick();
      return h.loans.slice(before).map((one) => [one.distancePct, one.worse]);
    };
    return { state, h, at };
  };

  // Catches: the coins sold at night without a word, and a phone that rings each time the price crosses the same step.
  it('tells its owner once at each step, not again while the price hovers there, and anew after it was well away', async () => {
    const { h, at } = owing();
    await h.watch.tick();
    expect(await at('0.1')).toEqual([]);
    expect(await at('0.0999')).toEqual([['9.9', undefined]]);
    expect(h.loans[0]).toMatchObject({ userId: ALICE, coin: 'BTC', price: '15,909' });
    for (const fall of ['0.101', '0.0999', '0.149', '0.051', '0.0999']) expect(await at(fall)).toEqual([]);
    expect(await at('0.049')).toEqual([['4.9', 2]]);
    for (const fall of ['0.051', '0.049', '0.12', '0.049']) expect(await at(fall)).toEqual([]);
    expect(await at('0.011')).toEqual([['1.1', 3]]);
    // A part was sold, and what is left stands further away for a moment.
    for (const fall of ['0.13', '0.011', '0']) expect(await at(fall, '477.27', 2)).toEqual([]);
    expect(await at('0.15')).toEqual([]);
    expect(await at('0.011')).toEqual([['1.1', undefined]]);
    expect(new Set(h.loans.map((one) => one.noticeKey)).size).toBe(4);
    // Paid back, and borrowed again.
    expect(await at(null, '0')).toEqual([]);
    await h.watch.tick();
    h.advance(REST_AGAIN_MS);
    expect(await at('0.08')).toEqual([['8', undefined]]);
    expect(h.calls.openOrders).toBe(0);
  });

  // Catches: an account without a trade that is looked at once an hour while its coins fall.
  it('is looked at as often as a trade, and every minute while it is near', async () => {
    const { h, at } = owing();
    await h.watch.tick();
    const looks = async (ms: number) => {
      const before = h.calls.positions;
      h.advance(ms);
      await h.watch.tick();
      return h.calls.positions - before;
    };
    expect(await looks(NEAR_POS_AGAIN_MS + 1_000)).toBe(0);
    expect(await looks(ACTIVE_POS_AGAIN_MS)).toBe(1);
    await at('0.08');
    expect(await looks(NEAR_POS_AGAIN_MS + 1_000)).toBe(1);
  });

  // Catches: silence while nobody knows the price, which reads as "all is well". Or the same message again every two hours of it.
  it.each([
    ['its price is missing', (state: ReturnType<typeof owing>['state']) => void (state.loans[WALLET_A] = makeLoan(null))],
    ['the exchange doesn’t answer', (state: ReturnType<typeof owing>['state']) => void (state.failPositions = true)],
  ])('says once that nobody can look when %s', async (_, breaks) => {
    const { state, h, at } = owing();
    await h.watch.tick();
    breaks(state);
    for (let i = 0; i < 14; i++) {
      h.advance(60_000);
      await h.watch.tick();
    }
    expect(h.unwatched).toEqual([]);
    for (let i = 0; i < 200; i++) {
      h.advance(60_000);
      await h.watch.tick();
    }
    expect(h.unwatched.map((one) => [one.userId, one.minutes, one.loan])).toEqual([[ALICE, 15, true]]);
    state.failPositions = false;
    expect(await at('0.04')).toEqual([['4', undefined]]);
  });

  // Catches: another person's loan on this phone, and one of two warnings that stands in for the other.
  it('tells nobody else, and a trade beside it keeps its own warning', async () => {
    const state = {
      accounts: [
        { userId: ALICE, owner: WALLET_A, subAccount: null },
        { userId: BOB, owner: WALLET_B, subAccount: null },
      ],
      positions: {
        [WALLET_A]: [makePosition({ liquidationPrice: { known: true, value: parseAmount('46000') } })],
        [WALLET_B]: [] as UserVenuePosition[],
      },
      orders: { [WALLET_A]: [makeStop({ price: parseAmount('49900') })], [WALLET_B]: [] },
      loans: { [WALLET_A]: makeLoan('0.011') },
    };
    const h = makeHarness(state);
    await h.watch.tick();
    expect(h.loans.map((one) => [one.userId, one.distancePct])).toEqual([[ALICE, '1.1']]);
    expect(h.published.map((one) => [one.userId, one.symbol, one.distancePct])).toEqual([[ALICE, 'BTC-PERP', '8']]);
    state.positions[WALLET_A] = [];
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect([h.loans.length, h.published.length]).toEqual([1, 1]);
  });

  // Catches: a trade that closes by force unannounced, because only the loan beside it couldn't be read.
  it('still warns of a trade while the loan can’t be read, says so once, and doesn’t repeat the loan’s step after it', async () => {
    const near = makePosition({ liquidationPrice: { known: true, value: parseAmount('46000') } });
    const safe = makePosition({ liquidationPrice: { known: true, value: parseAmount('20000') } });
    const state = {
      positions: { [WALLET_A]: [safe] },
      orders: { [WALLET_A]: [makeStop({ price: parseAmount('49900') })] },
      loans: { [WALLET_A]: makeLoan('0.08') },
      failLoans: false,
    };
    const h = makeHarness(state);
    await h.watch.tick();
    expect([h.loans.length, h.published.length]).toEqual([1, 0]);
    state.failLoans = true;
    state.positions[WALLET_A] = [near];
    for (let i = 0; i < 40; i++) {
      h.advance(60_000);
      await h.watch.tick();
    }
    expect(h.published.map((one) => [one.userId, one.symbol])).toEqual([[ALICE, 'BTC-PERP']]);
    expect(h.unwatched.map((one) => [one.userId, one.minutes, one.loan])).toEqual([[ALICE, 15, true]]);
    state.failLoans = false;
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect([h.loans.length, h.published.length]).toEqual([1, 1]);
  });

  // Catches: coins that are gone in the morning without a word, one sale told twice, and somebody else's.
  it('tells its owner once what was sold, also when everything was, and after a message that didn’t leave', async () => {
    const state = {
      accounts: [
        { userId: ALICE, owner: WALLET_A, subAccount: null },
        { userId: BOB, owner: WALLET_B, subAccount: null },
      ],
      positions: {},
      orders: {},
      loans: { [WALLET_A]: makeLoan('0.5'), [WALLET_B]: makeLoan('0.5') } as Record<string, UserVenueLoan>,
      moves: {} as Record<string, UserVenueOwnMove[]>,
      failSoldNotice: false,
    };
    const h = makeHarness(state);
    const look = async () => {
      h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
      const before = h.sold.length;
      await h.watch.tick();
      return h.sold.slice(before).map((one) => [one.userId, one.sold, one.paid, one.before, one.owed]);
    };
    const move = (no: number, asset: string, amount: string, debt: string): UserVenueOwnMove =>
      partial<UserVenueOwnMove>({
        moveId: `own-move:loan-sale:${no}:${asset}`,
        with: 'loan',
        direction: 'out',
        asset,
        amount: parseAmount(amount),
        debt: parseAmount(debt),
        movedAt: h.now(),
      });
    // The loan itself, and a part of it paid back: neither is a sale.
    state.moves[WALLET_A] = [move(1, 'USDC', '100', '-100')];
    await h.watch.tick();
    state.loans[WALLET_A] = makeLoan('0.3', '596.58', 2);
    expect(await look()).toEqual([]);
    state.moves[WALLET_A].push(move(2, 'BTC', '0.00898701', '-119.316'));
    state.loans[WALLET_A] = makeLoan('0.2', '477.264', 3);
    state.failSoldNotice = true;
    expect(await look()).toEqual([]);
    state.failSoldNotice = false;
    expect(await look()).toEqual([[ALICE, [{ coin: 'BTC', amount: '0.00898701' }], '119.32', '596.58', '477.27']]);
    expect(h.soldKeys).toEqual([h.soldKeys[0], h.soldKeys[0]]);
    expect(await look()).toEqual([]);
    // A crash takes all of it, of two coins in one go. Nothing is owed any more.
    state.moves[WALLET_A].push(move(3, 'BTC', '0.04', '-400'), move(3, 'HYPE', '2', '-77.264'));
    state.loans[WALLET_A] = makeLoan(null, '0', 4);
    const both = [
      { coin: 'BTC', amount: '0.04' },
      { coin: 'HYPE', amount: '2' },
    ];
    expect(await look()).toEqual([[ALICE, both, '477.26', '477.27', '0.00']]);
    expect(await look()).toEqual([]);
    expect(h.soldKeys.at(-1)).not.toBe(h.soldKeys[0]);
    // Two sales between two looks, and a part paid back after them: each says what was owed at its own time, and the second starts where the first ended.
    state.moves[WALLET_B] = [move(4, 'BTC', '0.00898701', '-119.316')];
    h.advance(1_000);
    state.moves[WALLET_B].push(move(5, 'BTC', '0.0072', '-95.4528'));
    h.advance(1_000);
    state.moves[WALLET_B].push(move(6, 'USDC', '100', '-100'));
    state.loans[WALLET_B] = makeLoan('0.3', '281.8112', 6);
    expect((await look()).map(([, , , ...owed]) => owed)).toEqual([
      ['596.58', '477.27'],
      ['477.27', '381.82'],
    ]);
  });

  // Catches: a warning that got lost on its way, and one that rings twice because it was sent again under another name.
  it('sends a warning that didn’t leave again under the same name', async () => {
    const { state, h, at } = owing();
    await h.watch.tick();
    state.failLoanNotice = true;
    expect(await at('0.08')).toEqual([]);
    state.failLoanNotice = false;
    expect(await at('0.08')).toEqual([['8', undefined]]);
    expect(await at('0.08')).toEqual([]);
    expect(h.loanKeys).toEqual([h.loanKeys[0], h.loanKeys[0]]);
  });
});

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

    // User adds a valid full stop and fills/updates; after `ordersAgainMs`, unprotected rearms without firing.
    state.orders[WALLET_A] = [makeStop()];
    h.advance(ordersAgainMs(1) + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(1);

    // Stop is later cancelled externally; after periodic sweep, fires again with crossing = 1.
    state.orders[WALLET_A] = [];
    h.advance(ordersAgainMs(1) + 1_000);
    await h.watch.tick();
    expect(h.published).toHaveLength(2);
    expect(h.published[1]?.alertKey).toBe(`urgent:${ALICE}:${VENUE_ID}:${WALLET_A}:-:BTC-PERP:unprotected:1`);
  });

  // Catches: a stop that was taken back at the exchange, still counted from a list that was read before that, so that its person hears nothing.
  it('takes no stop from an old list, looks again, and says what it then sees', async () => {
    const state: Parameters<typeof makeHarness>[0] = {
      positions: { [WALLET_A]: [makePosition()] },
      orders: { [WALLET_A]: [makeStop()] },
      ordersOldMs: 5 * 60_000,
    };
    const h = makeHarness(state);
    await h.watch.tick();
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    // It counted for nothing, so it is asked for again with every look and not in five minutes.
    expect(h.calls.openOrders).toBe(2);
    expect(h.published).toHaveLength(0);
    state.ordersOldMs = 0;
    state.orders[WALLET_A] = [];
    h.advance(ACTIVE_POS_AGAIN_MS + 1_000);
    await h.watch.tick();
    expect(h.published).toMatchObject([{ userId: ALICE, symbol: 'BTC-PERP', danger: 'no_stop' }]);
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

  /** What was sent about one trade without a stop, and how often the account's worth was asked for. */
  const sent = async (position: Partial<UserVenuePosition>, more: Partial<Parameters<typeof makeHarness>[0]>) => {
    const h = makeHarness({ positions: { [WALLET_A]: [makePosition(position)] }, orders: { [WALLET_A]: [] }, ...more });
    await h.watch.tick();
    const [{ danger, cost, costIsMost, basis }] = h.published as [UrgentNoticeEvent];
    return [danger, cost, costIsMost, basis, h.calls.accountSummary];
  };
  const liquidation = (value: string) => ({ liquidationPrice: { known: true as const, value: parseAmount(value) } });

  // Catches: "That would cost you up to $3,260", the size of the whole trade, for a trade at its liquidation whose account couldn't be read.
  it('at liquidation says what lies behind the trade, and no sum where nobody could read that', async () => {
    const failed = { equity: { [WALLET_A]: '300' }, failSummary: true };
    for (const [side, at, past] of [
      ['long', '50000', '50500'],
      ['short', '50000', '49500'],
    ] as const)
      for (const price of [at, past]) {
        expect(await sent({ side, ...liquidation(price) }, { equity: { [WALLET_A]: '300' } })).toEqual([
          'forced_close',
          '300',
          true,
          'liquidation',
          1,
        ]);
        expect(await sent({ side, ...liquidation(price) }, failed)).toEqual(['forced_close', null, false, 'unread', 1]);
      }
    // its own margin is all that an isolated one can take, and that comes with the trade
    const own = { marginMode: 'isolated', margin: parseAmount('200'), unrealisedPnl: parseAmount('-20'), ...liquidation('50000') } as const;
    expect(await sent(own, failed)).toEqual(['forced_close', '180', true, 'liquidation', 0]);
  });

  // The exchange works a liquidation price out from the money behind the trade. So what the way there costs is the same whether that money was read or not:
  // at 1.25% to be left there, 0.0652 BTC at $47,500 with $201.72 behind them.
  it('says what the way to liquidation costs from the exchange’s own price, with or without the account’s worth', async () => {
    const way = ['forced_close', '163', false, 'liquidation', 1];
    expect(await sent(liquidation('47500'), { equity: { [WALLET_A]: '201.72' } })).toEqual(way);
    expect(await sent(liquidation('47500'), { failSummary: true })).toEqual(way);
  });

  // Catches: a loss of $687 for a trade in a list of markets with $120 of its own, for which nobody had asked.
  it('counts a trade in a separate list with the money of that list, and says no sum where that is not known', async () => {
    const other = { symbol: 'xyz:BTC-PERP' };
    const rich = { equity: { [WALLET_A]: '10000' } };
    expect(await sent(other, { ...rich, lists: { xyz: '120' } })).toEqual(['no_stop', '120', true, 'worst_day', 1]);
    expect(await sent(other, { ...rich, lists: { xyz: '900' } })).toEqual(['no_stop', '687', false, 'worst_day', 1]);
    const unknown: Partial<Parameters<typeof makeHarness>[0]>[] = [
      { lists: null },
      { lists: { abc: '900' } },
      { lists: { xyz: '900' }, failSummary: true },
    ];
    for (const one of unknown) expect(await sent(other, { ...rich, ...one })).toEqual(['no_stop', null, false, 'unread', 1]);
    // the exchange's own list has its own money too, and one balance behind all lists is behind this one
    expect(await sent({}, { equity: { [WALLET_A]: '120' }, lists: { xyz: '900' } })).toEqual(['no_stop', '120', true, 'worst_day', 1]);
    expect(await sent(other, { equity: { [WALLET_A]: '120' } })).toEqual(['no_stop', '120', true, 'worst_day', 1]);
    expect(await sent({ ...other, ...liquidation('50000') }, { ...rich, lists: { xyz: '120' } })).toEqual([
      'forced_close',
      '120',
      true,
      'liquidation',
      1,
    ]);
  });

  // Catches: "up to $300" for a trade that can take 120, because the 180 behind an isolated one were counted behind it as well.
  it('leaves out what lies behind the isolated trades, each taken from the money that it lies in', async () => {
    const said = async (equity: string, isolated: Partial<UserVenuePosition>, more: Partial<Parameters<typeof makeHarness>[0]> = {}) => {
      // 200 put in and 20 of that lost: 180
      const apart = { symbol: 'ETH-PERP', marginMode: 'isolated', margin: parseAmount('200'), unrealisedPnl: parseAmount('-20') } as const;
      const stop = { symbol: isolated.symbol ?? apart.symbol };
      const h = makeHarness({
        positions: { [WALLET_A]: [makePosition(), makePosition({ ...apart, ...isolated })] },
        orders: { [WALLET_A]: [makeStop(stop)] },
        equity: { [WALLET_A]: equity },
        ...more,
      });
      await h.watch.tick();
      return h.published.map(({ symbol, cost, costIsMost }) => [symbol, cost, costIsMost]);
    };
    // one balance: 300 − 180, and 1,000 − 180 = 820 is more than the 687 of the worst day
    expect(await said('300', {})).toEqual([['BTC-PERP', '120', true]]);
    expect(await said('1000', {})).toEqual([['BTC-PERP', '687', false]]);
    // a stock on the same balance, and one in a coin that never lay in it
    const stock = { symbol: 'xyz:BTC-PERP' };
    expect(await said('300', stock)).toEqual([['BTC-PERP', '120', true]]);
    const market = partial<UserVenueMarket>({ ...stock, kind: 'perpetual', marginBalance: 'USDC', marginAccount: { known: false } });
    expect(await said('300', stock, { practice: true, market })).toEqual([['BTC-PERP', '120', true]]);
    expect(await said('300', stock, { coin: 'USDH' })).toEqual([['BTC-PERP', '300', true]]);
    // where each list has money of its own, only the isolated trades of the same one
    expect(await said('300', stock, { lists: { xyz: '900' } })).toEqual([['BTC-PERP', '300', true]]);
    expect(await said('300', {}, { lists: { xyz: '900' } })).toEqual([['BTC-PERP', '120', true]]);
    // the figures don't fit together: no sum
    expect(await said('100', {})).toEqual([['BTC-PERP', null, false]]);
  });

  // Catches: Home names the loss for a practice share while its notice says the amount is unreadable.
  it('uses the practice perpetual’s own USDC balance, with the same loss cap as the trade', async () => {
    const symbol = 'xyz:TSLA-PERP';
    const market = partial<UserVenueMarket>({ symbol, kind: 'perpetual', marginBalance: 'USDC', marginAccount: { known: false } });
    const shared = { symbol, size: parseAmount('0.86') }; // $43,000 at the fixture's mark
    const account = { practice: true, market, equity: { [WALLET_A]: '5877' } } as const;
    expect(await sent(shared, account)).toEqual(['no_stop', '5,877', true, 'worst_day', 1]);
    const larger = await sent({ ...shared, size: parseAmount('1.2') }, { ...account, equity: { [WALLET_A]: '9173.35' } });
    expect(larger).toEqual(['no_stop', '9,173.35', true, 'worst_day', 1]);
    const own = { ...shared, marginMode: 'isolated', margin: parseAmount('120'), ...liquidation('47500') } as const;
    expect(await sent(own, account)).toEqual(['forced_close', '120', true, 'liquidation', 0]);

    const unread = ['no_stop', null, false, 'unread', 1];
    expect(await sent(shared, { market })).toEqual(unread); // partner sandbox, same market fields
    expect(await sent(shared, { ...account, failSummary: true })).toEqual(unread);
    for (const other of [
      { symbol: 'xyz:OTHER-PERP' },
      { kind: 'spot' },
      { marginBalance: 'PURR' },
      { marginBalance: null },
      { marginAccount: { known: true, value: { name: 'other', collateralAsset: 'PURR', marginMode: 'cross' } } },
    ] as const) {
      expect(await sent(shared, { ...account, market: { ...market, ...other } })).toEqual(unread);
    }
  });

  // Catches: 120 PURR behind a trade told as $120, and what a move costs in PURR told in dollars. At $4 a PURR both are four times that.
  it('says no sum for a trade in a list whose money isn’t dollars, or where nobody says what it is', async () => {
    const shared = { equity: { [WALLET_A]: '10000' }, lists: { xyz: '120' } };
    const own = { marginMode: 'isolated', margin: parseAmount('120'), ...liquidation('47500') } as const;
    for (const coin of ['PURR', null]) {
      expect(await sent({ symbol: 'xyz:BTC-PERP' }, { ...shared, coin })).toEqual(['no_stop', null, false, 'unread', 1]);
      expect(await sent({ symbol: 'xyz:BTC-PERP', ...own }, { coin })).toEqual(['forced_close', null, false, 'unread', 0]);
    }
    expect(await sent({ symbol: 'xyz:BTC-PERP', ...own }, {})).toEqual(['forced_close', '120', true, 'liquidation', 0]);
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
