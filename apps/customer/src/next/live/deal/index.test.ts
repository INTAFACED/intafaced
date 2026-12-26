import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueOwnActions } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/venue-api';
import { still } from '../../base/known';
import type { Hold, Known, Order, Past, Position, Time, Told } from '../../plug';
import { LOADING, type Answer, type Get, type Store } from '../store';

const T0 = Date.parse('2026-12-24T10:00:00.000Z');
const OLD = Date.parse('2026-12-01T10:00:00.000Z');
const partial = <T>(some: Partial<T>): T => some as T;

const mocks = vi.hoisted(() => {
  type Listener = () => void;
  function box<T>(initial: T): Store<T> & { set(next: T): void } {
    let now = initial;
    const watchers = new Set<Listener>();
    return {
      read: () => now,
      watch(onChange) {
        watchers.add(onChange);
        return () => void watchers.delete(onChange);
      },
      set(next) {
        now = next;
        for (const tell of watchers) tell();
      },
    };
  }
  const t0 = Date.parse('2026-12-24T10:00:00.000Z');
  const owner = box('u1:0xabc:1');
  const orders = box<Known<readonly Order[]>>({ is: 'known', value: [], at: t0 });
  const past = box<Known<readonly Past[]>>({ is: 'known', value: [], at: t0 });
  const positions = box<Known<readonly Position[]>>({ is: 'known', value: [], at: t0 });
  const weekFills = box<Answer<VenueFill[]>>({ value: [], at: t0 });
  const weekFunding = box<Answer<VenueFundingPayment[]>>({ value: [], at: t0 });
  const signed = box<Answer<VenueOwnActions>>({
    value: { actions: [], more: false, asOf: new Date(t0).toISOString() },
    at: t0,
  });
  type Everything = {
    fills: readonly VenueFill[];
    funding: readonly VenueFundingPayment[];
    gaps: readonly { of: string; came: boolean; words: string }[];
  };
  const everything = box<Answer<Everything>>({ value: { fills: [], funding: [], gaps: [] }, at: t0 });
  const settledFrom = box<Time>(-Infinity);
  const settledStore: Store<boolean> = {
    read: () => settledFrom.read() === -Infinity,
    watch: (onChange) => settledFrom.watch(onChange),
  };
  return { owner, orders, past, positions, weekFills, weekFunding, signed, everything, settledFrom, settledStore };
});

vi.mock('../account', () => ({
  since: '2026-12-17T00:00:00.000Z',
  whose: (get: Get) => get(mocks.owner),
  orders: mocks.orders,
  past: mocks.past,
  positions: mocks.positions,
  readFills: (get: Get) => get(mocks.weekFills),
  funding: (get: Get) => get(mocks.weekFunding),
  own: () => (get: Get) => get(mocks.signed),
}));

vi.mock('../money/lists', () => ({
  listed: mocks.everything,
}));

vi.mock('../money/settled', () => ({
  isHere: (get: Get, from: Time) => get(mocks.settledFrom) <= from,
  settled: mocks.settledStore,
}));

vi.mock('../services', () => ({
  api: { read: () => ({ call: vi.fn() }) },
}));

import { createDeal, historyReady } from './index';
import { lazyDeals } from './lazy';

const makeFill = (
  fillId: string,
  order: string,
  symbol: string,
  filledAt: string,
  side: 'buy' | 'sell',
  amount: string,
  positionBefore: string,
  price: string,
  realisedPnl = '0',
): VenueFill =>
  partial<VenueFill>({
    fillId,
    venueClientOrderId: order,
    symbol,
    side,
    amount,
    positionBefore,
    price,
    venueFee: '0.05',
    builderFee: '0.01',
    feeAsset: 'USDC',
    role: 'taker',
    realisedPnl,
    origin: 'user',
    filledAt,
  });

const emptyHolds = still<readonly Hold[]>({ is: 'known', value: [], at: T0 });
const emptyTold = still<readonly Told[]>({ is: 'known', value: [], at: T0 });

describe('createDeal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 60_000);
    mocks.owner.set('u1:0xabc:1');
    mocks.orders.set({ is: 'known', value: [], at: T0 });
    mocks.past.set({ is: 'known', value: [], at: T0 });
    mocks.positions.set({ is: 'known', value: [], at: T0 });
    mocks.weekFills.set({ value: [], at: T0 });
    mocks.weekFunding.set({ value: [], at: T0 });
    mocks.everything.set({ value: { fills: [], funding: [], gaps: [] }, at: T0 });
    mocks.settledFrom.set(-Infinity);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: the chart losing its figures to a second loading state when an open trade gets its own address.
  it('reads the trade by its own id immediately after the open trade arrives', async () => {
    const market = 'BTC-PERP';
    mocks.positions.set({
      is: 'known',
      value: [partial<Position>({ market, side: 'long', size: '1', entry: '90000', openedAt: T0 })],
      at: T0,
    });
    mocks.weekFills.set({
      value: [makeFill('f1', '0xopen', market, new Date(T0).toISOString(), 'buy', '1', '0', '90000')],
      at: T0,
    });
    const deal = lazyDeals(async () => createDeal({ holds: emptyHolds, became: emptyTold }));
    const open = deal(market, null);
    expect(open.read().is).toBe('loading');
    const stop = open.watch(() => {});
    await vi.waitFor(() => expect(open.read().is).toBe('known'));
    stop();
    const first = open.read();
    if (first.is !== 'known') throw new Error('Expected an open trade');
    expect(first.value.id).toBe('0xopen');
    expect(deal(market, first.value.id).read()).toEqual(first);
    expect(deal(market, null).read()).toBe(first);
  });

  // Catches: mutating ++read in whose() busting live()'s cache, producing unstable snapshots and dropping 'old' on refresh.
  it('keeps stable snapshots for id=null, retains old on refresh, and resets when the position changes', () => {
    mocks.positions.set({
      is: 'known',
      value: [partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', entry: '90000', openedAt: T0 })],
      at: T0,
    });
    mocks.weekFills.set({
      value: [makeFill('f1', '0xopen', 'BTC-PERP', new Date(T0).toISOString(), 'buy', '1', '0', '90000')],
      at: T0,
    });

    const deal = createDeal({ holds: emptyHolds, became: emptyTold })('BTC-PERP', null);
    const first = deal.read();
    const second = deal.read();
    expect(first.is).toBe('known');
    expect(Object.is(first, second)).toBe(true);

    vi.advanceTimersByTime(5_000);
    expect(Object.is(deal.read(), first)).toBe(true);

    // Transient refresh on the same open trade keeps the cached snapshot as 'old'.
    mocks.weekFills.set(LOADING);
    const refreshing = deal.read();
    expect(refreshing.is).toBe('old');
    if (first.is === 'known' && refreshing.is === 'old') {
      expect(refreshing.value).toEqual(first.value);
      expect(refreshing.at).toBe(first.at);
    }

    // Closing the position changes the trade identity and clears the stale snapshot.
    mocks.positions.set({ is: 'known', value: [], at: T0 + 10_000 });
    expect(deal.read()).toEqual({ is: 'loading' });
  });

  // Catches: "There is no trade of yours at this address" about a trade that is over, once the exchange lists its funding only together with another's.
  it('keeps the page of a trade whose funding nobody can share out, and gives it no result', () => {
    const [day, hour] = ['2026-12-02', (h: string) => `2026-12-02T${h}:30:00.000Z`];
    const fills = [
      makeFill('a1', '0xa', 'BTC-PERP', hour('01'), 'buy', '1', '0', '100'),
      makeFill('a2', '0xb', 'BTC-PERP', hour('05'), 'sell', '1', '1', '110', '10'),
      makeFill('b1', '0xc', 'BTC-PERP', hour('07'), 'buy', '1', '0', '100'),
      makeFill('b2', '0xd', 'BTC-PERP', hour('09'), 'sell', '1', '1', '105', '5'),
    ];
    const row = partial<VenueFundingPayment>({
      symbol: 'BTC-PERP',
      side: 'long',
      amount: '-0.6',
      periodAt: `${day}T00:00:00.000Z`,
      samples: 6,
    });
    mocks.everything.set({ value: { fills, funding: [row], gaps: [] }, at: T0 });
    const seen = createDeal({ holds: emptyHolds, became: emptyTold })('BTC-PERP', '0xa').read();
    expect(seen).toMatchObject({ is: 'known', value: { id: '0xa', is: 'closed', made: '10', fees: '0.12', funding: null, net: null } });
    expect('value' in seen && seen.value.gaps[0]).toContain('lists older funding by the day');
  });

  // Catches: long.openedAt ?? Date.now() skipping historical fills verification while older history is still backfilling.
  it('waits for settled history when openedAt is null and holds older deals in loading until covered', () => {
    mocks.settledFrom.set(T0);
    const get: Get = (one) => one.read();
    expect(historyReady(get, null)).toBe(false);
    expect(historyReady(get, OLD)).toBe(false);
    expect(historyReady(get, T0)).toBe(true);

    mocks.everything.set({
      value: {
        fills: [
          makeFill('f1', '0xold', 'ETH-PERP', new Date(OLD).toISOString(), 'buy', '1', '0', '3000'),
          makeFill('f2', '0xclose', 'ETH-PERP', new Date(OLD + 60_000).toISOString(), 'sell', '1', '1', '3100', '100'),
        ],
        funding: [],
        gaps: [],
      },
      at: T0,
    });

    const deal = createDeal({ holds: emptyHolds, became: emptyTold })('ETH-PERP', '0xold');
    expect(deal.read()).toEqual({ is: 'loading' });

    mocks.settledFrom.set(-Infinity);
    expect(historyReady(get, null)).toBe(true);
    expect(deal.read()).toMatchObject({ is: 'known', value: { id: '0xold', openedAt: OLD } });
  });
});
