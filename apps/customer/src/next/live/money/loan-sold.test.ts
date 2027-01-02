import { expect, it } from 'vitest';
import type { Event } from '../../plug.ts';
import { withSales } from './loan-sold.ts';
import type { Apart } from './moved.ts';

const move = (asset: string, debt: string | undefined, at: string, over: Partial<Apart> = {}): Apart => ({
  moveId: `${asset} ${at}`,
  with: 'loan',
  direction: 'out',
  asset,
  amount: '1',
  place: 'loan',
  debt,
  movedAt: at,
  ...over,
});

// Catches: coins the exchange sold that stand only in Activity, and money somebody paid back themselves told as such a sale.
it('puts what was sold for a loan among what happened, at its time, and nothing else of those moves', () => {
  const fee: Event = {
    id: 'fee',
    at: Date.parse('2027-01-02T02:00:00Z'),
    what: 'fee',
    words: 'Fee',
    market: null,
    amount: '-1',
    state: 'done',
  };
  const moves = [
    move('BTC', '-119.316', '2027-01-02T03:00:00Z'),
    move('USDC', '-100', '2027-01-02T04:00:00Z'),
    move('HYPE', undefined, '2027-01-02T04:00:00Z'),
    move('BTC', '596.58', '2027-01-02T04:00:00Z', { direction: 'in' }),
    move('BTC', undefined, '2027-01-02T04:00:00Z', { with: 'vault' }),
  ];
  expect(withSales([fee], moves).map((one) => [one.id, one.words, one.forLoan])).toEqual([
    ['BTC 2027-01-02T03:00:00Z', 'BTC sold to pay back your loan', 'BTC'],
    ['fee', 'Fee', undefined],
  ]);
  const all = [fee];
  expect(withSales(all, moves.slice(1))).toBe(all);
});
