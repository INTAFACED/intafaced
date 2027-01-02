// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dec } from '../../data/decimal';
import type { VenueListedWithdrawal } from '../../features/protocol/venue-wallet/venue-account-api';
import type { VenueArrival, VenueFill, VenueFundingPayment, VenueMarket, VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';

const w = vi.hoisted(() => {
  let spotUsdc = '100';
  /** The most of our fee that was agreed to. */
  const most = { now: '0.5' };
  const calls: string[] = [];
  const asked: string[] = [];
  const waits: unknown[] = [];
  const store = <T>(value: T) => ({ read: () => value, watch: () => () => {} });
  return {
    setSpot: (next: string) => void (spotUsdc = next),
    calls,
    asked,
    waits,
    most,
    owner: store({ address: '0x00000000000000000000000000000000000000aa' as string | null, unknown: false }),
    venueStatus: store({ up: { venue: { practice: true }, builder: { address: '0xb', feeBps: '2.5' } }, closed: null }),
    listing: store({
      data: {
        value: [
          { symbol: 'ETH-PERP', kind: 'perpetual', makerFeeBps: { known: true, value: '1.5' }, takerFeeBps: { known: true, value: '4.5' } },
        ],
        asOf: '2026-12-31T00:00:00.000Z',
      },
      failure: null,
      at: 1,
    }),
    userId: store<string | null>('ann'),
    venue: store({
      accountMode: async (owner: string) => {
        calls.push(owner);
        return {
          ok: true as const,
          data: {
            value: {
              mode: 'standard' as const,
              spot: [{ asset: 'USDC', free: spotUsdc, locked: '0', total: spotUsdc }],
              perps: [],
              actions: null,
            },
            asOf: new Date().toISOString(),
          },
        };
      },
      builderFeeApproval: async () => ({ ok: true as const, data: { value: most.now, asOf: new Date().toISOString() } }),
      positions: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
      openOrders: async () => ({ ok: true as const, data: { value: waits, asOf: new Date().toISOString() } }),
      leverage: async (_: string, symbol: string) => {
        asked.push(symbol);
        const value = { symbol, leverageBps: 200_000, marginMode: 'isolated' as const };
        return { ok: true as const, data: { value, asOf: new Date().toISOString() } };
      },
    }),
  };
});

vi.mock('./services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services')>();
  return { ...actual, owner: w.owner, userId: w.userId, venue: w.venue, listing: w.listing, venueStatus: w.venueStatus };
});

import { waitingOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import { untilBeat } from '../../shared/together';
import { withdrawable, eventsOf, fillsOf, mode, MOVES_MS, openOrders, orderSent, ordersOf, positionOf, risked } from './account';
import { totalOf } from './moves/owned';
import { derive, has } from './store';

afterEach(() => void vi.useRealTimers());

const arrival = (over: Partial<VenueArrival> = {}): VenueArrival => ({
  arrivalId: 'a1',
  kind: 'deposit',
  asset: 'USDC',
  amount: '500',
  arrivedAt: '2026-12-25T00:00:00.000Z',
  ...over,
});

const withdrawal = (over: Partial<VenueListedWithdrawal> = {}): VenueListedWithdrawal => ({
  nonce: 'w1',
  asset: 'USDC',
  amount: '100',
  destination: null,
  status: 'done',
  fee: { known: false },
  networkFee: { known: false },
  askedAt: '2026-12-25T01:00:00.000Z',
  ...over,
});

describe('what came, went and moved at the exchange', () => {
  // Catches: a past that is wrong for longer than half a minute after a reward, because a list was handed the same kept answer twice. On a line that
  // takes over a second, asking every fifteen seconds did that.
  it('is never told from longer than thirty seconds ago, however slow the line is and whenever the lists begin', () => {
    /** How long an answer of the exchange is kept for whoever asks again (`READ_FRESH_MS.heavy`). */
    const KEPT_MS = 15_000;
    /** Three lists come out of the one answer. The longest that one of them stood on what the exchange had said, in five minutes. */
    const longest = (everyMs: number, takes: number, begins: readonly number[]): number => {
      let kept = { asked: -Infinity, at: -Infinity };
      let worst = 0;
      const lists = begins.map((next) => ({ next, says: Infinity }));
      for (;;) {
        const one = lists.reduce((a, b) => (b.next < a.next ? b : a));
        if (one.next > 300_000) return worst;
        if (one.next - kept.at >= KEPT_MS) kept = { asked: one.next, at: one.next + takes };
        const answered = Math.max(one.next, kept.at);
        worst = Math.max(worst, answered - one.says);
        [one.says, one.next] = [kept.asked, answered + untilBeat(everyMs, answered)];
      }
    };
    const worstOf = (everyMs: number) =>
      Math.max(
        ...[80, 400, 1_200, 1_900].flatMap((takes) => [0, 700, 5_300, 9_100].map((late) => longest(everyMs, takes, [0, late, late * 1.4]))),
      );
    expect(worstOf(MOVES_MS)).toBeLessThanOrEqual(30_000);
    expect(worstOf(15_000)).toBeGreaterThan(30_000);
  });
});

describe('eventsOf', () => {
  // Catches: raw coin quantities like `0.05 ETH` emitted into USD `Event.amount` and rendered as `+$0.05` / `−$0.05` across screens; types and schemas allow any decimal string in `Event.amount`.
  it('emits null Event.amount for non-USD coin deposits and withdrawals while preserving the coin quantity in words', () => {
    const out = eventsOf(
      [
        arrival({ arrivalId: 'eth-dep', kind: 'deposit', asset: 'ETH', amount: '0.05', arrivedAt: '2026-12-25T03:00:00.000Z' }),
        arrival({ arrivalId: 'sol-in', kind: 'transfer_in', asset: 'SOL', amount: '2', arrivedAt: '2026-12-25T02:00:00.000Z' }),
      ],
      [withdrawal({ nonce: 'eth-out', asset: 'ETH', amount: '0.05', askedAt: '2026-12-25T04:00:00.000Z' })],
      [],
      [],
    );

    expect(out).toMatchObject([
      { id: 'withdrawal:eth-out', what: 'withdrawal', words: '0.05 ETH withdrawn', amount: null, state: 'done' },
      { id: 'eth-dep', what: 'deposit', words: '0.05 ETH deposited', amount: null, state: 'done' },
      { id: 'sol-in', what: 'transfer', words: '2 SOL received', amount: null, state: 'done' },
    ]);
  });

  // Catches: dropping USD `Event.amount` for dollar assets or failing to normalize futures collateral names like `USDC-PERP`; types allow `amount: null` for every event.
  it('keeps signed USD Event.amount for dollar deposits and withdrawals', () => {
    const out = eventsOf(
      [
        arrival({ arrivalId: 'usdc-dep', kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: '2026-12-25T02:00:00.000Z' }),
        arrival({ arrivalId: 'perp-dep', kind: 'deposit', asset: 'USDC-PERP', amount: '700', arrivedAt: '2026-12-25T03:00:00.000Z' }),
        arrival({ arrivalId: 'usdt-in', kind: 'transfer_in', asset: 'USDT', amount: '250', arrivedAt: '2026-12-25T01:00:00.000Z' }),
      ],
      [withdrawal({ nonce: 'usdc-out', asset: 'USDC', amount: '100', askedAt: '2026-12-25T04:00:00.000Z' })],
      [],
      [],
    );

    expect(out).toMatchObject([
      { id: 'withdrawal:usdc-out', what: 'withdrawal', words: 'USDC withdrawn', amount: '-100', state: 'done' },
      { id: 'perp-dep', what: 'deposit', words: 'USDC deposited', amount: '700', state: 'done' },
      { id: 'usdc-dep', what: 'deposit', words: 'USDC deposited', amount: '500', state: 'done' },
      { id: 'usdt-in', what: 'transfer', words: 'USDT received', amount: '250', state: 'done' },
    ]);
  });

  // Catches: a non-dollar fee on a later fill being subtracted from the whole order's dollar result.
  it('omits the effect of a mixed-fee order and keeps the dollar effect of a separate order', () => {
    const fill = {
      fillId: 'first',
      venueClientOrderId: 'mixed',
      symbol: 'BTC-PERP',
      side: 'sell',
      role: 'taker',
      amount: '1',
      price: '100',
      positionBefore: '2',
      realisedPnl: '5',
      venueFee: '0.5',
      builderFee: '0',
      feeAsset: 'USDC-PERP',
      filledAt: '2026-12-25T05:01:00.000Z',
    } as const;
    const out = eventsOf(
      [],
      [],
      [
        { ...fill, fillId: 'second', positionBefore: '1', feeAsset: 'HYPE', filledAt: '2026-12-25T05:02:00.000Z' },
        fill,
        { ...fill, fillId: 'other', venueClientOrderId: 'dollar', realisedPnl: '10', filledAt: '2026-12-25T05:00:00.000Z' },
      ],
      [],
    );

    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'first', what: 'trade', amount: '10' });
    expect(out[0]).not.toHaveProperty('effect');
    expect(out[1]).toMatchObject({ id: 'other', what: 'trade', amount: '10', effect: '9.5' });
  });
});

describe('an account with ten thousand fills and a thousand open orders', () => {
  const START = Date.parse('2026-12-20T00:00:00.000Z');
  const when = (minute: number) => new Date(START + minute * 60_000).toISOString();
  /** Newest first, as the exchange sends them, and two fills to an order. */
  const traded = Array.from({ length: 10_000 }, (_, i): VenueFill => {
    const n = 9_999 - i;
    return {
      fillId: `f${n}`,
      venueClientOrderId: `o${n >> 1}`,
      symbol: n % 4 < 2 ? 'BTC-PERP' : 'ETH-PERP',
      side: n % 4 < 2 ? 'buy' : 'sell',
      role: 'taker',
      amount: '0.01',
      price: `${60_000 + n}.5`,
      positionBefore: '1',
      realisedPnl: n % 8 < 2 ? null : `${(n % 90) - 45}.123456`,
      venueFee: '0.0123',
      builderFee: '0.001',
      feeAsset: n % 50 === 0 ? 'HYPE' : 'USDC',
      filledAt: when(n >> 1),
    };
  });
  const paid = Array.from({ length: 160 }, (_, i): VenueFundingPayment => {
    return { paymentId: `p${i}`, symbol: 'BTC-PERP', amount: '-0.25', periodAt: when(i * 60) } as VenueFundingPayment;
  });
  const open = Array.from({ length: 1_000 }, (_, i) =>
    waitingOrder({ symbol: 'BTC-PERP', side: 'buy', venueOrderId: `${i}`, venueClientOrderId: `c${i}`, price: `${50_000 + i}` }),
  );
  const last = open.slice(0, 100).map((order, i) => ({ order, placedAt: when(i) }));
  /** The same said by objects nobody has seen, so that nothing kept can answer for it. */
  const anew = <T>(one: T): T => structuredClone(one);

  // Catches: past trades, fills or orders that keep an earlier amount, time or fill because a kept row answered for one that changed; types and
  // schemas allow any of them, and the other tests ask only once. It also holds that an unchanged row isn't worked out again (#19978).
  it('says exactly what it would say from nothing after every kind of news, and keeps every row that the news is not about', () => {
    const fromNothing = (...of: Parameters<typeof eventsOf>) => eventsOf(...anew(of));
    const first = eventsOf([arrival()], [withdrawal()], traded, paid);
    const trades = new Set(first.filter((one) => one.what === 'trade'));
    expect(trades.size).toBe(5_000);

    const funded = [{ ...paid[0]!, paymentId: 'new', amount: '-1' }, ...paid];
    const came = [arrival({ arrivalId: 'a2', amount: '7' }), arrival()];
    for (const news of [
      [[arrival()], [withdrawal()], traded, funded],
      [came, [withdrawal()], traded, paid],
      [[arrival()], [withdrawal({ status: 'pending' })], traded, paid],
    ] satisfies Parameters<typeof eventsOf>[]) {
      const next = eventsOf(...news);
      expect(next).toStrictEqual(fromNothing(...news));
      expect(next.filter((one) => trades.has(one))).toHaveLength(5_000);
    }

    // one more fill of the last order, a corrected one in the middle, and one that is gone
    const more = { ...traded[0]!, fillId: 'more', realisedPnl: '9', filledAt: when(5_000) };
    const corrected = traded.map((one, i) => (i === 5_000 ? { ...one, realisedPnl: '777' } : one));
    for (const rows of [[more, ...traded], corrected, traded.slice(1)]) {
      const next = eventsOf([], [], rows, paid);
      expect(next).toStrictEqual(fromNothing([], [], rows, paid));
      // the order it is about, and the one the news before was about
      expect(next.filter((one) => trades.has(one)).length).toBeGreaterThanOrEqual(4_998);
      expect(fillsOf(rows)).toStrictEqual(fillsOf(anew(rows)));
    }
    expect(fillsOf(traded)).toBe(fillsOf(traded));

    const waits = ordersOf(open, 1, last);
    const same = (now: typeof waits) => now.filter((one, i) => one === waits[i]).length;
    expect(waits).toStrictEqual(ordersOf(anew(open), 1, anew(last)));
    expect(same(ordersOf(open, 1, anew(last)))).toBe(1_000);
    const changed = open.map((one, i) => (i === 3 ? { ...one, filled: '0.5', remaining: '0.5' } : one));
    // each with how many orders the news leaves alone: a later read moves the time of those nobody has a time for
    for (const [rows, at, placed, kept] of [
      [changed, 1, last, 999],
      [open, 2, last, 100],
      [open, 2, last.slice(1), 99],
      [open, 2, null, 0],
      [open, 1, last.map((one, i) => (i === 0 ? { ...one, placedAt: when(9) } : one)), 999],
    ] as const) {
      ordersOf(open, 1, last).forEach((one, i) => (waits[i] = one));
      const next = ordersOf(rows, at, placed);
      expect(next).toStrictEqual(ordersOf(anew(rows), at, anew(placed)));
      expect(same(next)).toBe(kept);
    }

    // three runs each: the same funding news over fills it has seen, and over ones it hasn't
    const timed = (work: () => unknown): number => {
      const from = performance.now();
      work();
      return performance.now() - from;
    };
    for (const run of [1, 2, 3]) {
      const [unseen, news] = [anew(traded), [{ ...paid[0]!, paymentId: `run${run}` }, ...paid]];
      const whole = timed(() => eventsOf([], [], unseen, news));
      expect(timed(() => eventsOf([], [], traded, anew(news)))).toBeLessThan(whole);
    }
  });
});

describe('shared account.mode cadence', () => {
  // Catches: slowing account.mode to 60s starving standard-account spot/perps balances in coin buy/sell/stop previews.
  it('refreshes standard-account spot balances on the default 2s cadence', async () => {
    vi.useFakeTimers();
    const watched = derive((get) => mode(get));
    const stop = watched.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);

    const first = watched.read();
    expect(has(first)).toBe(true);
    if (!has(first)) throw new Error('expected mode');
    expect(totalOf([], first.value, 'USDC')).toBe(dec('100'));

    w.setSpot('250');
    await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 100);

    const next = watched.read();
    expect(has(next)).toBe(true);
    if (!has(next)) throw new Error('expected refreshed mode');
    expect(totalOf([], next.value, 'USDC')).toBe(dec('250'));
    expect(w.calls.length).toBeGreaterThanOrEqual(2);
    stop();
  });
});

// Catches: an order in a market that they set apart, counted as if the whole account stood behind it, because nobody read that setting (#19187).
it('reads what they set for a market where an order waits to open a trade, and for no other', async () => {
  const order = (symbol: string, over = {}) => waitingOrder({ symbol, side: 'buy', price: '0.76', remaining: '657', ...over });
  w.waits.push(order('XRP-PERP'), order('SOL-PERP', { side: 'sell', reduceOnly: true }), order('ETH/USDC'));
  const stop = risked.watch(() => {});
  try {
    await vi.waitFor(() => {
      const now = risked.read();
      expect(has(now) && now.value.set?.get('XRP-PERP')).toMatchObject({ leverageBps: 200_000, marginMode: 'isolated' });
    });
    expect([...new Set(w.asked)]).toEqual(['XRP-PERP']);
  } finally {
    stop();
  }
});

// Catches: "SOL stop loss can't be read right now." on Home for a second after every close of a trade without a stop, while nothing had failed (seen on the beta, 27 December).
it('says that newer orders are on their way right after an order left, and that they are unknown once they stay away', async () => {
  const long: VenuePosition = {
    symbol: 'BTC-PERP',
    side: 'long',
    size: '1',
    entryPrice: '1000',
    markPrice: '1040',
    unrealisedPnl: '40',
    marginMode: 'cross',
    margin: '52',
    leverageBps: 200_000,
    liquidationPrice: { known: false },
  };
  const read = derive((get) => openOrders(get));
  const stop = read.watch(() => {});
  try {
    await vi.waitFor(() => expect(has(read.read())).toBe(true));
    const before = read.read();
    if (!has(before)) throw new Error('expected orders');
    const told = (orders: typeof before) => {
      const { guardsRead, guardsCome } = positionOf(long, orders, null, undefined, null);
      return [guardsRead, guardsCome];
    };
    expect(told(before)).toEqual(['known', undefined]);

    orderSent('BTC-PERP');
    expect(told(before)).toEqual(['unknown', true]);
    expect(told({ ...before, late: true })).toEqual(['unknown', undefined]);
    expect(told({ ...before, at: before.at + 1 })).toEqual(['known', undefined]);

    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 5_001);
    expect(told(before)).toEqual(['unknown', undefined]);
  } finally {
    vi.restoreAllMocks();
    stop();
  }
});

// Catches: what a trade makes "if closed now" told with today's fee to somebody who agreed to a lower one, which is all that a close takes.
it('counts a way out at the fee they agreed to, and at today’s once they agreed to that', async () => {
  const { feeMostKey, leaveBps } = await import('./account');
  const { reloadVenueReads } = await import('../../features/trade/venue/shared-read');
  const out = derive((get) => [leaveBps(get, 'ETH-PERP'), leaveBps(get, 'ETH-PERP', true)]);
  const stop = out.watch(() => {});
  const again = (now: string) => {
    w.most.now = now;
    reloadVenueReads(feeMostKey(w.owner.read().address!));
  };
  try {
    expect(out.read()).toEqual([null, null]);
    await vi.waitFor(() => expect(out.read()).toEqual([dec('5'), dec('2')]));
    again('2.5');
    await vi.waitFor(() => expect(out.read()).toEqual([dec('7'), dec('4')]));
    // who never agreed to any closes without it
    again('0');
    await vi.waitFor(() => expect(out.read()).toEqual([dec('4.5'), dec('1.5')]));
  } finally {
    stop();
  }
});

// Catches: 150 of another coin counted as dollars, because no trade said what it counts in.
it('names the coin that a trade counts in where that is not USDC, and that nobody read it', () => {
  const trade = (symbol: string) =>
    ({ symbol, side: 'long', size: '1', entryPrice: '1', markPrice: '1', unrealisedPnl: '0', marginMode: 'isolated', margin: '1', leverageBps: 10_000, liquidationPrice: { known: false } }) as VenuePosition; // prettier-ignore
  const market = (marginAccount: VenueMarket['marginAccount']) => ({ symbol: 'flx:OIL-PERP', marginAccount }) as VenueMarket;
  const counts = (collateralAsset: string) => market({ known: true, value: { name: 'TEST', collateralAsset, marginMode: 'cross' } });
  const told = (symbol: string, rules: VenueMarket | undefined) =>
    positionOf(trade(symbol), { missing: 'loading' }, null, rules, null).dollar;
  expect(told('flx:OIL-PERP', counts('USDH'))).toBe('USDH');
  expect(told('xyz:TSLA-PERP', counts('USDC'))).toBeUndefined();
  // the practice exchange names none: everything lies in the one balance there
  expect(told('xyz:TSLA-PERP', market({ known: false }))).toBeUndefined();
  expect([told('flx:OIL-PERP', undefined), told('BTC-PERP', undefined)]).toEqual([null, undefined]);
});

it('exposes distinct venue order references on open orders and translates cancel reasons in past orders', async () => {
  const { orderOf, endedOrder } = await import('./account');
  const { endOf } = await import('./orders/record');
  const open = orderOf(
    waitingOrder({
      symbol: 'SOL-PERP',
      side: 'buy',
      price: '140',
      venueOrderId: '172ed2f2-1-1',
      venueClientOrderId: '0x9c4cad2bc72729c8c3bf0e1716bb3493',
    }),
    1000,
  );
  expect(open).toMatchObject({ id: '0x9c4cad2bc72729c8c3bf0e1716bb3493', venueId: '172ed2f2-1-1' });
  const sameId = orderOf(
    waitingOrder({ symbol: 'SOL-PERP', side: 'buy', price: '140', venueOrderId: 'same-1', venueClientOrderId: 'same-1' }),
    1000,
  );
  expect(sameId.venueId).toBeUndefined();
  const gone = { placedAt: new Date(2000).toISOString(), endedAt: new Date(9000).toISOString() };
  const [past] = endedOrder({
    order: waitingOrder({ symbol: 'SOL-PERP', side: 'buy', status: 'canceled', cancelReason: 'entry_ended' }),
    ...gone,
  });
  expect(past).toMatchObject({ at: 2000, endedAt: 9000 });
  expect(past).toMatchObject({ ended: 'cancelled', words: 'entry_ended', why: 'its entry ended before it filled' });
  expect(endOf(past!).why).toBe('its entry ended before it filled');
});

it('leaves a practice withdrawal unread when the exchange has no safe amount, even with known equity', () => {
  const now = { equity: '10000', asset: 'USDC', free: '8000' } as Parameters<typeof withdrawable>[1];
  expect(withdrawable((one) => one.read(), now)).toBeNull();
  expect(withdrawable((one) => one.read(), { ...now, withdrawable: '0' })).toBe('0');
});

// Catches: four targets listed in the order they were set, 53,000 · 54,962 · 52,935 · 54,976 (seen on the beta, 31 December).
it.each([
  ['long', 'sell', ['1050', '1100', '1200'], ['990', '950']],
  ['short', 'buy', ['990', '950'], ['1050', '1100', '1200']],
] as const)('lists the targets and stops of a %s with the one the price meets first in front', (side, closing, targets, stops) => {
  const held: VenuePosition = {
    symbol: 'BTC-PERP',
    side,
    size: '1',
    entryPrice: '1000',
    markPrice: '1000',
    unrealisedPnl: '0',
    marginMode: 'cross',
    margin: '50',
    leverageBps: 200_000,
    liquidationPrice: { known: false },
  };
  const exit = (price: string, role: 'take_profit' | 'stop_loss'): VenueOrder => ({
    venueOrderId: `${role}-${price}`,
    venueClientOrderId: null,
    symbol: 'BTC-PERP',
    side: closing,
    type: 'market',
    timeInForce: 'IOC',
    price,
    amount: '0.2',
    filled: '0',
    remaining: '0.2',
    averagePrice: null,
    status: 'open',
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: true,
    cancelReason: null,
    origin: role === 'stop_loss' ? 'stop' : 'take_profit',
    originRef: null,
    trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
  });
  const mixed = <T>(all: readonly T[]) => [...all.slice(1), all[0]!];
  const value = [...mixed(targets).map((at) => exit(at, 'take_profit')), ...mixed(stops).map((at) => exit(at, 'stop_loss'))];
  const { guards } = positionOf(held, { value, at: 1, late: false } as never, null, undefined, null);
  const of = (kind: string) => guards!.filter((one) => one.kind === kind).map((one) => one.trigger);
  expect([of('target'), of('stop')]).toEqual([targets, stops]);
});
