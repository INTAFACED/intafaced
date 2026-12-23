import { describe, expect, it } from 'vitest';
import { dec, str } from '../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { hurtFixture, stopOrder, waitingOrder } from '../../features/trade/risk/__fixtures__/hurt-fixture';
import { whatIf } from './act';
import { dayRange, exitTold, figuresAt, joined, queue, slippageBps, standsAt } from './figures';
import type { SoFar } from './orders/so-far';
import { cents } from './orders/words';
import { tradesOf } from './trades-of';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-23T00:30:00.000Z');
const candle = (hoursAgo: number, highPrice: string, lowPrice: string) => ({
  openAt: new Date(Date.parse('2026-12-23T00:00:00.000Z') - hoursAgo * HOUR).toISOString(),
  openPrice: lowPrice,
  highPrice,
  lowPrice,
  closePrice: highPrice,
  baseVolume: '1',
});

describe('what a size costs in the book', () => {
  const book = {
    asks: [
      { price: '100', size: '10' },
      { price: '101', size: '1000' },
    ],
    bids: [{ price: '99', size: '20' }],
  };
  it('costs nothing at the best price, and more where the order runs deeper', () => {
    const cost = slippageBps(book);
    expect(cost['1000']?.buy).toBe('0');
    // 1,000 at 100 and 4,000 at 101: 49.60396 coins for 5,000
    expect(Number(cost['5000']?.buy)).toBeCloseTo(79.84, 2);
  });
  it('says nothing about a size the book cannot fill', () => {
    const cost = slippageBps(book);
    expect(cost['5000']?.sell).toBeNull();
    expect(cost['1000000']?.buy).toBeNull();
    expect(slippageBps({ asks: [], bids: [] })['1000']).toEqual({ buy: null, sell: null });
  });
});

describe('the book in wide steps', () => {
  it('asks the exchange for the figures that make the step, at any price', () => {
    // 46,720: four figures are steps of 10, three of 100, two of 1,000, and it joins no wider than that
    expect(['1', '10', '25', '100', '1000', '10000'].map((step) => figuresAt('46720', step))).toEqual([null, '4', '4', '3', '2', '2']);
    expect(['0.1', '1', '10'].map((step) => figuresAt('1502.3', step))).toEqual([null, '4', '3']);
    expect(['0.00001', '0.0001'].map((step) => figuresAt('0.12345', step))).toEqual([null, '4']);
    expect([figuresAt(undefined, '10'), figuresAt('46720', '0')]).toEqual([null, null]);
  });
  // Catches: a wall counted twice where the live book and the wide one meet, or an old size shown at a price that the live book sees.
  it('is live as far as the live book reaches, and the exchange’s wide one behind that', () => {
    const near = [
      { price: '46719', size: '1' },
      { price: '46712', size: '2' },
      { price: '46705', size: '4' },
    ];
    const far = [
      { price: '46710', size: '9' },
      { price: '46700', size: '11' },
      { price: '46690', size: '30' },
    ];
    // 46,710 holds 1 and 2 now, whatever was there before. The live book ends inside 46,700, where the wide one saw 11.
    expect(joined(near, far, '10', 'bids')).toEqual([
      { price: '46710', size: '3' },
      { price: '46700', size: '11' },
      { price: '46690', size: '30' },
    ]);
    const asks = [
      { price: '46721', size: '1' },
      { price: '46731', size: '5' },
    ];
    expect(joined(asks, [{ price: '46740', size: '2' }], '10', 'asks')).toEqual([
      { price: '46730', size: '1' },
      { price: '46740', size: '5' },
    ]);
    expect(joined(near, [], '10', 'bids')).toHaveLength(2);
    expect(joined([], far, '10', 'bids')).toEqual(far);
  });
});

describe('the range of the last 24 hours', () => {
  it('counts the candle the day began in, and nothing before it', () => {
    const rows = [candle(26, '900', '1'), candle(25, '800', '2'), candle(24, '110', '90'), candle(3, '120', '95'), candle(0, '105', '99')];
    expect(dayRange(rows, HOUR, NOW)).toEqual({ high: '120', low: '90' });
  });
  it('is not known while the candles begin later', () => {
    expect(dayRange([candle(5, '120', '95'), candle(0, '105', '99')], HOUR, NOW)).toBeNull();
    expect(dayRange([], HOUR, NOW)).toBeNull();
  });
});

// Catches: a loss drawn as if the stop weren't there, and a profit drawn past the target.
describe('a position at another price', () => {
  const at = (trigger: string) => ({ trigger }) as never;
  const held = { side: 'long', size: '0.004', entry: '47160', stop: at('46212'), target: at('48000'), liquidation: null } as const;
  const say = (one: Parameters<typeof standsAt>[0], price: string) => {
    const { profit, parted: _parted, ...rest } = standsAt(one, price);
    return { ...rest, profit: str(profit) };
  };
  it('stops at its stop, at its target, and at a liquidation that comes before the stop', () => {
    expect(say(held, '44802')).toEqual({ ends: 'stop', price: '46212', profit: '-3.792' });
    expect(say(held, '50000')).toEqual({ ends: 'target', price: '48000', profit: '3.36' });
    expect(say({ ...held, liquidation: '46500' }, '44802')).toEqual({ ends: 'liquidation', price: '46500', profit: '-2.64' });
    expect(say(held, '47000')).toEqual({ ends: null, price: '47000', profit: '-0.64' });
  });
  it('does the same for a short', () => {
    const short = { ...held, side: 'short', stop: at('48000'), target: at('46000') } as const;
    expect(say(short, '50000')).toEqual({ ends: 'stop', price: '48000', profit: '-3.36' });
    expect(say(short, '45000')).toEqual({ ends: 'target', price: '46000', profit: '4.64' });
  });
});

// Catches: a stop for a part drawn as if it closed everything, and the farther of two targets counted before the nearer one.
describe('a position with an exit for a part', () => {
  const guard = (kind: 'stop' | 'target', trigger: string, covers: string) =>
    ({ orderId: trigger, kind, trigger, covers, state: 'armed', rests: 'exchange' }) as const;
  const held = { side: 'long', size: '2', entry: '100', stop: null, target: null, liquidation: null } as const;
  it('closes that part there, and the rest goes on', () => {
    // half of 2 leaves at 95 for −5, the other one stands at 90 for −10
    expect(standsAt({ ...held, stop: { trigger: '95', covers: '0.5' } }, '90')).toEqual({
      ends: null,
      price: '90',
      profit: dec('-15'),
      parted: true,
    });
    // 1 leaves at 110 for 10, the last one at 120 for 20: 120 for both would be 40, so no one price may stand for the whole
    const guards = [guard('target', '120', '1'), guard('target', '110', '1'), guard('stop', '95', '2')];
    expect(standsAt({ ...held, guards }, '130')).toEqual({ ends: 'target', price: '120', profit: dec('30'), parted: true });
    expect(standsAt({ ...held, guards }, '115')).toEqual({ ends: null, price: '115', profit: dec('25'), parted: true });
    // two halves at the same price leave at one: −5 each
    const twice = [guard('stop', '95', '1'), { ...guard('stop', '95', '1'), orderId: 'other' }];
    expect(standsAt({ ...held, guards: twice }, '90')).toEqual({ ends: 'stop', price: '95', profit: dec('-10'), parted: false });
    // the rest is liquidated at 80 after half was stopped at 95: −5 and −20
    const near = { ...held, liquidation: '80', guards: [guard('stop', '95', '1')] };
    expect(standsAt(near, '70')).toEqual({ ends: 'liquidation', price: '80', profit: dec('-25'), parted: true });
  });
});

// Catches: what a position makes at a price without the orders that fill on the way there: one that adds past its stop, or one that closes a part.
describe('a position with orders that fill on the way', () => {
  const MARKET = 'BTC-PERP';
  const held = {
    ...hurtFixture('isolated').positions[0]!,
    symbol: MARKET,
    side: 'long',
    size: '2',
    entryPrice: '100',
    markPrice: '100',
  } as const;
  const rests = (id: string, side: 'buy' | 'sell', price: string, more: Partial<VenueOrder> = {}) =>
    waitingOrder({ symbol: MARKET, side, price, venueOrderId: id, venueClientOrderId: id, ...more });
  const at = (price: string, orders: VenueOrder[], end: string | null = null) => {
    const position: VenuePosition = { ...held, unrealisedPnl: '0', liquidationPrice: end ? { known: true, value: end } : { known: false } };
    const then = whatIf({ [MARKET]: price }, { account: { ...hurtFixture('isolated'), positions: [position], orders }, sums: NOW_SUMS });
    return [then.positions[0], then.equity];
  };
  const NOW_SUMS = { equity: '1000', free: '500', marginUsed: '20' };
  const stop = stopOrder(MARKET, 'sell', '90', '2');
  it('counts them, each at its own price, and says how many', () => {
    // the stop closes 2 at 90 for −20, and before it 1 was bought at 95, which stands at 85 for −10
    expect(at('85', [stop, rests('a', 'buy', '95')])).toEqual([
      expect.objectContaining({ price: '85', profit: '-30', ends: null, fills: 1 }),
      '970',
    ]);
    // one that closes 1 at 110 for 10; the other 1 stands at 120 for 20
    expect(at('120', [rests('b', 'sell', '110', { reduceOnly: true })])).toEqual([
      expect.objectContaining({ price: '120', profit: '30', ends: null, fills: 1 }),
      '1030',
    ]);
    // 3 are liquidated at 80: 2 for −40, and the one that was bought at 95 for −15
    expect(at('70', [rests('a', 'buy', '95')], '80')[0]).toMatchObject({ price: '80', profit: '-55', ends: 'liquidation' });
    // both leave at 110, so nothing stands at 120
    expect(at('120', [rests('c', 'sell', '110', { reduceOnly: true, remaining: '2' })])[0]).toMatchObject({ price: '110', profit: '20' });
  });
  it('is the same as before where none fills', () => {
    const [then] = at('85', [stop, rests('d', 'buy', '80')]);
    expect(then).toMatchObject({ price: '90', profit: '-20', ends: 'stop' });
    expect(then).not.toHaveProperty('fills');
  });
});

// Catches: a trade that lost told as one that won, because its funding or its minus sign was left out.
describe('what a finished trade earned', () => {
  const fill = (at: string, side: 'buy' | 'sell', positionBefore: string, realisedPnl: string) => ({
    fillId: at,
    symbol: 'BTC-PERP',
    side,
    amount: '1',
    price: '100',
    positionBefore,
    realisedPnl,
    venueFee: '0.5',
    builderFee: '0.1',
    filledAt: `2026-12-22T${at}:00.000Z`,
  });
  const paid = (at: string, amount: string, symbol = 'BTC-PERP') => ({ symbol, amount, periodAt: `2026-12-22T${at}:00.000Z` });
  it('counts its fees and the funding of its own time and market, and nothing else', () => {
    const fills = [fill('10:30', 'buy', '0', '0'), fill('12:30', 'sell', '1', '10')];
    const payments = [
      paid('10:00', '-50'),
      paid('11:00', '-7'),
      paid('12:00', '-5'),
      paid('12:00', '-90', 'ETH-PERP'),
      paid('13:00', '-50'),
    ];
    const [one] = tradesOf(fills as never, payments as never, new Map());
    expect(one?.result).toBe('-3.2');
  });
  it('keeps the minus of a loss under one dollar', () => {
    expect([cents('-0.5'), cents('-0.001'), cents('0.009'), cents('-1234.561')]).toEqual(['-0.50', '-0.01', '0.00', '-1,234.57']);
  });
});

it('runs only so many at once, lets the first one through, and goes on after a failure', async () => {
  const inTurn = queue(1);
  const order: string[] = [];
  const run = (name: string, first?: boolean) =>
    inTurn(async () => {
      order.push(name);
      await Promise.resolve();
      if (name === 'a') throw new Error('refused');
    }, first).catch(() => undefined);
  await Promise.all([run('a'), run('b'), run('c'), run('front', true)]);
  expect(order).toEqual(['a', 'front', 'b', 'c']);
});

// Catches: the loss of the stop placed first shown, though the price meets a nearer one before it and that one closes everything.
describe('the stop that a position shows', () => {
  const rests = (price: string, remaining: string, role = 'stop_loss') =>
    ({
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      reduceOnly: true,
      remaining,
      venueClientOrderId: `${role}:${price}`,
      trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
    }) as Partial<VenueOrder> as VenueOrder;
  const held = (end: string | null = null) =>
    ({
      symbol: 'BTC-PERP',
      side: 'long',
      size: '1',
      entryPrice: '100',
      markPrice: '100',
      liquidationPrice: end === null ? { known: false } : { known: true, value: end },
    }) as VenuePosition;
  const sum = { net: '-0.05', parted: false } as SoFar;
  // Leaving costs 5 hundredths of a percent, and coming in cost 0.05.
  const told = (orders: VenueOrder[], end?: string) => exitTold(held(end), orders, 'stop_loss', { sum, bps: dec('5') });
  it.each([
    // 5 down to 95, 0.0475 for leaving and 0.05 for coming in
    ['the nearer of two that each cover it all', [rests('80', '1'), rests('95', '1')], undefined, '95', '-5.0975', '-5', undefined],
    // 0.6 leaves at 95 and the other 0.4 at 90: 3 + 4, and 0.0285 + 0.018 + 0.05
    ['two parts, each at its own price', [rests('90', '1'), rests('95', '0.6')], undefined, '95', '-7.0965', '-7', undefined],
    ['one for the whole position, which the exchange writes with size 0', [rests('95', '0')], undefined, '95', '-5.0975', '-5', undefined],
    ['a part, and no more than that', [rests('95', '0.25')], undefined, '95', null, '-1.25', '0.25'],
    ['only what comes before the liquidation', [rests('95', '0.25'), rests('80', '1')], '85', '95', null, '-1.25', '0.25'],
    ['nothing, when the liquidation comes before all of them', [rests('80', '1')], '85', '80', null, '0', '0'],
  ] as const)('counts %s', (_name, orders, end, trigger, result, open, covers) => {
    expect(told([...orders], end)).toEqual({
      orderId: `stop_loss:${trigger}`,
      trigger,
      result,
      open,
      ...(covers === undefined ? {} : { covers }),
    });
  });
});
