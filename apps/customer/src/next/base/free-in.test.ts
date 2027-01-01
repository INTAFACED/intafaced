import { expect, it } from 'vitest';
import { buysWith, freeAt, freeIn, freeOnce, heldMore, modeIn, type Rests, type Spendable } from './free-in';

// What the exchange named for one account in the same second, 26 December 2026.
const account: Spendable = { free: '9030.00', freeIsolated: '5329.92', freeOn: [{ dex: 'xyz', free: '5329.92' }], withdrawable: '5329.92' };

// Catches: $9,030.00 offered where the exchange takes $5,329.92, on a stock, with margin of its own, or to buy a coin.
it('each market says what the exchange lets a new trade use there', () => {
  expect(freeIn(account, 'BTC-PERP', 'cross')).toBe('9030.00');
  expect(freeIn(account, 'BTC-PERP', 'isolated')).toBe('5329.92');
  for (const mode of ['cross', 'isolated', null] as const) expect(freeIn(account, 'xyz:SP500-PERP', mode)).toBe('5329.92');
  expect(buysWith(account)).toBe('5329.92');
  // What a purchase is judged by wins over every other figure.
  expect(buysWith({ free: '1857.24', withdrawable: '1857.24', buysCoins: '0' })).toBe('0');
  // Money of its own for coins, and an exchange with one figure for everything.
  expect(buysWith({ ...account, forCoins: { all: '12', free: '10' } })).toBe('10');
  const one = { free: '100', withdrawable: '80' };
  expect([freeIn(one, 'xyz:SP500-PERP', 'isolated'), freeIn(one, 'BTC-PERP', null), buysWith(one)]).toEqual(['100', '100', '100']);
});

// Catches: $86,761.76 shown where the exchange takes $86,757.67, and $209,845.84 for $209,918.91: own orders already wait against an open trade.
it('own orders against an open trade: that market has its own figure, and only that one', () => {
  const now: Spendable = {
    free: '100',
    withdrawable: '100',
    heldAt: [
      { symbol: 'BTC-PERP', heldMore: '4.09' },
      { symbol: 'ETH-PERP', heldMore: '-73.07' },
      { symbol: 'SOL-PERP', heldMore: '120' },
      { symbol: 'DOGE-PERP', heldMore: null },
    ],
  };
  const all = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'DOGE-PERP', 'XRP-PERP'].map((market) => freeIn(now, market, 'cross'));
  expect(all).toEqual(['95.91', '173.07', '0', null, '100']);
  // Nothing free: how much is held back too much is no longer said, so nobody promises money from it.
  expect(freeIn({ ...now, free: '0' }, 'ETH-PERP', 'cross')).toBeNull();
  expect(freeIn({ ...now, free: '0' }, 'BTC-PERP', 'cross')).toBe('0');
});

it('exits far from the price leave less for a trade on their side alone', () => {
  const now: Spendable = {
    free: '100',
    withdrawable: '100',
    heldAt: [
      { symbol: 'BTC-PERP', heldMore: '4' },
      { symbol: 'BTC-PERP', heldMore: '30', side: 'sell' },
    ],
  };
  expect([freeIn(now, 'BTC-PERP', 'cross', 'long'), freeIn(now, 'BTC-PERP', 'cross', 'short')]).toEqual(['96', '66']);
  expect(freeIn(now, 'BTC-PERP', 'cross')).toBe('96');
});

it('what nobody said is not known, and never the figure of another market', () => {
  expect(freeIn(account, 'BTC-PERP', null)).toBeNull();
  expect(freeIn(account, 'flx:GOLD-PERP', 'cross')).toBeNull();
  expect(freeIn({ ...account, free: null }, 'BTC-PERP', 'cross')).toBeNull();
  expect(buysWith({ ...account, unread: ['withdrawable'] })).toBeNull();
});

it('a new trade gets the margin of the open one, then the only one there is, then what is set', () => {
  expect(modeIn({ isolatedOnly: true }, 'cross', undefined)).toBe('cross');
  expect(modeIn({ isolatedOnly: true }, undefined, 'cross')).toBe('isolated');
  expect(modeIn({}, undefined, 'isolated')).toBe('isolated');
  expect(modeIn({}, undefined, undefined)).toBeUndefined();
});

// Catches: $297.57 offered at 1x where an order that waits at 2x takes $99.94 of it with the change (the beta, 27 December 2026).
it('own orders that wait keep more at a lower leverage, and less at a higher one', () => {
  const buy = { side: 'buy', size: '263', price: '0.76' } as const;
  const sell = { side: 'sell', size: '100', price: '0.8' } as const;
  const more = (from: string, to: string, waits = [buy] as Parameters<typeof heldMore>[0], adds = true) =>
    heldMore(waits, { from, to, adds });
  expect([more('2', '1'), more('5', '1'), more('1', '5'), more('2', '2'), more('2', '1', [])]).toEqual([
    '99.94',
    '159.904',
    '-159.904',
    '0',
    '0',
  ]);
  // Both sides wait: the practice exchange counts both, the other one the larger side.
  expect([more('2', '1', [buy, sell]), more('2', '1', [buy, sell], false)]).toEqual(['139.94', '99.94']);
  // Rounded up to the last digit, as the exchange does.
  expect(more('1', '3', [{ side: 'buy', size: '1', price: '1' }])).toBe('-0.666666666666666666');
  expect([freeOnce('100', '120'), freeOnce('0', '-5'), freeOnce('0', '5'), freeOnce(null, '5')]).toEqual(['-20', null, '-5', null]);

  const order: Rests = {
    market: 'XRP-PERP',
    side: 'buy',
    kind: 'limit',
    size: '300',
    filled: '37',
    price: '0.76',
    trigger: null,
    closesOnly: false,
  };
  const at = (picked: string, orders: Rests[] | null = [order], set: string | null = '2') =>
    freeAt('297.57', 'XRP-PERP', { orders, set, picked, adds: true, side: 'long', rate: '1' });
  expect([at('1'), at('2'), at('4')]).toEqual(['197.63', '297.57', '347.54']);
  expect(at('1', [{ ...order, size: '1000' }])).toBe('0');
  expect(at('1', [{ ...order, filled: { remaining: '263' } }])).toBe('197.63');
  // Elsewhere, only closing, waiting for a price or for its entry: none of them keeps anything here.
  const none: Partial<Rests>[] = [
    { market: 'BTC-PERP' },
    { closesOnly: true },
    { trigger: '0.7', kind: 'stop' },
    { waitsFor: 'its entry' },
  ];
  expect(
    at(
      '1',
      none.map((one) => ({ ...order, ...one })),
      null,
    ),
  ).toBe('297.57');
  // The larger side is held for both, so the smaller one may use what is left of it: 114 for the purchase, all 300 of it although 37 have filled, and
  // 40 for the sale at 0.8.
  const sale: Rests = { ...order, side: 'sell', size: '100', filled: '0', price: '0.8' };
  const beside = (side: 'long' | 'short', picked = '2', adds = false, free = '297.57') =>
    freeAt(free, 'XRP-PERP', { orders: [order, sale], set: '2', picked, adds, side, rate: '1' });
  expect([beside('long'), beside('short'), beside('short', '2', true)]).toEqual(['297.57', '371.57', '297.57']);
  // At 1x the purchase needs 114 more, and 80 of it are the sale's.
  expect([beside('long', '1'), beside('short', '1')]).toEqual(['183.57', '331.57']);
  // Where nothing is free the exchange no longer says how far below that it is.
  expect([beside('long', '2', false, '0'), beside('short', '2', false, '0')]).toEqual(['0', null]);
  // Nobody read what waits, or how the market is set: then it isn't known.
  expect([at('1', null), at('1', [order], null)]).toEqual([null, null]);
});
