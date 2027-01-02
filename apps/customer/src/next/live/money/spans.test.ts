import { expect, it } from 'vitest';
import { dec, str, ZERO } from '../../../data/decimal';
import { NOTHING, type Moment, type Parts } from './past';
import { changeIn } from './spans';
import { lineOf, spanOf } from './spans-sum';

const d = (amount: string) => dec(amount)!;
/** What a moment is worth, and what happened from then until now. */
const at = (t: number, worth: string, did: Partial<Record<keyof Parts, string>> = {}): Moment => ({
  ...NOTHING,
  ...Object.fromEntries(Object.entries(did).map(([line, amount]) => [line, d(amount)])),
  t,
  worth: d(worth),
});
const span = (first: Moment, last: Moment, note: string | null = null) => ({ first, last, note });

// Catches: $499 that went from MetaMask to the wallet we made told as made by trading, as come in or as gone, and a day that reads otherwise while it is
// under way than once it is there.
it('tells money between two of their wallets in no line, also while it is on its way', () => {
  // trading made 10 in the one and lost 4 in the other, and 499 went over
  const from = span(at(0, '1000', { trading: '10', apart: '-499', crossed: '-499' }), at(9, '511'));
  const way = spanOf([from, span(at(0, '200', { trading: '-4' }), at(9, '196'))], d('499'));
  const there = spanOf([from, span(at(0, '200', { trading: '-4', apart: '499', crossed: '499' }), at(9, '695'))], ZERO);
  expect(changeIn(way)).toMatchObject({ from: '1200', to: '1206', deposits: '0', withdrawals: '0', trading: '6', coins: '0' });
  expect(changeIn(way).apart).toBeUndefined();
  expect(changeIn(there)).toEqual(changeIn(way));
});

// Catches: a step of $499 in the line where money only went from one of their wallets to the other, and a wallet that they used later drawn as money that
// came in then.
it('draws one line over several wallets, without a step where money only went between them', () => {
  const one = [at(0, '1000', { crossed: '-499' }), at(5, '1000', { crossed: '-499' }), at(6, '501'), at(9, '511')];
  const two = [at(4, '200', { crossed: '499' }), at(7, '699'), at(9, '695')];
  const line = (hole: number, flying = ZERO) =>
    lineOf(
      [one, two].map((moments) => ({ moments, stopped: null })),
      flying,
      hole,
    ).map(({ t, worth }) => [t, str(worth)]);
  expect(line(100)).toEqual([
    [0, '1200'],
    [4, '1200'],
    [5, '1200'],
    [6, '1200'],
    [7, '1203.333333333333333333'],
    [9, '1206'],
  ]);
  // where one of them knows nothing for longer than that, nobody knows the sum
  expect(line(3).map(([t]) => t)).toEqual([0, 5, 6, 7, 9]);
});
