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
  expect(inTrading({ equity: '3', unread: ['equity'], inTrading: '17' })).toEqual({ all: '17', parts: [] });
});
