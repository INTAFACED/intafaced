import { expect, it } from 'vitest';
import { add } from '../../base/dec.ts';
import { takeOff } from './loan-off.ts';

const bar = (free: string, coins: string | null, more: string | null = null) => [
  { id: 'trading', name: 'Free in trading', amount: free },
  { id: 'wallet', name: 'Your wallet', amount: '70' },
  ...(coins === null ? [] : [{ id: 'trading-coins-In coins', name: 'Coins in trading', amount: coins }]),
  ...(more === null ? [] : [{ id: 'trading-positions-Behind them', name: 'Behind your trades', amount: more }]),
];
const drawn = (parts: ReturnType<typeof bar>) => parts.map(({ name, amount }) => [name, amount]);

// Catches: borrowed dollars that stand in the bar as their own, because the coins behind them have no price or fell below the debt.
it('takes a debt off the coins, and the rest off the dollars it came in as, so that the parts come to what is theirs', () => {
  const plain = bar('1600', '6000');
  takeOff('-600', 'trading', plain);
  expect(drawn(plain)).toEqual([
    ['Free in trading', '1600'],
    ['Your wallet', '70'],
    ['Coins less your loan', '5400'],
  ]);
  const none = bar('1600', null);
  takeOff('-600', 'trading', none);
  expect(drawn(none)).toEqual([
    ['Dollars less your loan', '1000'],
    ['Your wallet', '70'],
  ]);
  // All of it may still leave.
  expect(none[0]).toMatchObject({ leaves: '1600' });
  const fallen = bar('100', '400', '900');
  takeOff('-600', 'trading', fallen);
  expect(drawn(fallen)).toEqual([
    ['Dollars less your loan', '0'],
    ['Your wallet', '70'],
    ['Coins less your loan', '0'],
    ['Dollars less your loan', '800'],
  ]);
  expect(fallen.reduce((sum, { amount }) => add(sum, amount), '0')).toBe('870');
});
