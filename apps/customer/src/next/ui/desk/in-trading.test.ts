import { expect, it } from 'vitest';
import { inTrading } from './core';

// Catches separate futures dollars being called coins, including when a negative balance hides part of the coins.
it('keeps separate futures equity with futures when breaking down the trading total', () => {
  expect(inTrading({ equity: '10', separateDollars: '3', inTrading: '13' })).toEqual({ all: '13', parts: [] });
  const split = inTrading({
    equity: '10',
    separateDollars: '-14.999999999999999999',
    forCoins: { all: '5', free: '5' },
    inTrading: '8.000000000000000001',
  });
  expect(split.parts.map(({ name, cents }) => [name, cents])).toEqual([
    ['For futures', '-5'],
    ['Dollars for coins', '5'],
    ['Coins', '8'],
  ]);
  // Catches: a debt told as fewer coins, and what is lent out as more of them.
  const borrowed = inTrading({ equity: '1500', inTrading: '1040', loans: { lent: '0', owed: '500' } });
  expect(borrowed.parts.map(({ name, cents }) => [name, cents])).toEqual([
    ['For futures', '1500'],
    ['Coins', '40'],
    ['Borrowed', '-500'],
  ]);
  const lent = inTrading({ equity: '600', inTrading: '1000', loans: { lent: '400', owed: '0' } });
  expect(lent.parts.map(({ name, cents }) => [name, cents])).toEqual([
    ['For futures', '600'],
    ['Lent out', '400'],
  ]);
  expect(inTrading({ equity: null, inTrading: '17' })).toEqual({ all: '17', parts: [] });
});
