import { expect, it } from 'vitest';
import { buysWith, freeIn, modeIn, type Spendable } from './free-in';

// What the exchange named for one account in the same second, 26 December 2026.
const account: Spendable = { free: '9030.00', freeIsolated: '5329.92', freeOn: [{ dex: 'xyz', free: '5329.92' }], withdrawable: '5329.92' };

// Catches: $9,030.00 offered where the exchange takes $5,329.92, on a stock, with margin of its own, or to buy a coin.
it('each market says what the exchange lets a new trade use there', () => {
  expect(freeIn(account, 'BTC-PERP', 'cross')).toBe('9030.00');
  expect(freeIn(account, 'BTC-PERP', 'isolated')).toBe('5329.92');
  for (const mode of ['cross', 'isolated', null] as const) expect(freeIn(account, 'xyz:SP500-PERP', mode)).toBe('5329.92');
  expect(buysWith(account)).toBe('5329.92');
  // Money of its own for coins, and an exchange with one figure for everything.
  expect(buysWith({ ...account, forCoins: { all: '12', free: '10' } })).toBe('10');
  const one = { free: '100', withdrawable: '80' };
  expect([freeIn(one, 'xyz:SP500-PERP', 'isolated'), freeIn(one, 'BTC-PERP', null), buysWith(one)]).toEqual(['100', '100', '100']);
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
