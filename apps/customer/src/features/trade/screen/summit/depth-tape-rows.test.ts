import { describe, expect, it } from 'vitest';
import { formatAmount } from '../../../../shared/money';
import type { VenuePrint } from '../../venue-api';
import { largeFrom, takenBy, tradeOf, tradesFrom } from './depth-tape-rows';

const print = (tradeId: string, price: string, amount: string, takerSide: 'buy' | 'sell' | null = 'buy'): VenuePrint => ({
  tradeId,
  symbol: 'BTC-PERP',
  price,
  amount,
  takerSide,
  tradedAt: '2026-12-04T03:00:00.000Z',
});
const usual = Array.from({ length: 9 }, (_, i) => tradeOf(print(`u${i}`, '100', '1')));

describe('the tape', () => {
  // Catches: the floor compared with the number of coins, not their value, so a large trade in a cheap coin passes and one in a dear coin doesn't; both are scaled integers.
  it('hides trades worth less than the floor, by exact value and not by size', () => {
    const trades = [tradeOf(print('a', '0.1', '10000')), tradeOf(print('b', '99999', '0.01')), tradeOf(print('c', '100000', '0.01'))];
    expect(tradesFrom(trades, '1000').map((trade) => trade.id)).toEqual(['a', 'c']);
    expect(tradesFrom(trades, null)).toBe(trades);
  });

  // Catches: the usual trade taken as the average, which one very large trade lifts until nothing is marked; both are valid thresholds.
  it('calls a trade large at ten times the usual one, or at the value the trader picked', () => {
    expect(formatAmount(largeFrom(usual, null)!)).toBe('1000');
    expect(formatAmount(largeFrom([...usual, tradeOf(print('big', '100', '5000'))], null)!)).toBe('1000');
    expect(formatAmount(largeFrom(usual, '50000')!)).toBe('50000');
  });

  // Catches: a quiet market's third trade marked as large against only two others; the sum works from the first trade on.
  it('calls nothing large while there are too few trades to know the usual size', () => {
    expect(largeFrom(usual.slice(0, 3), null)).toBeNull();
  });

  // Catches: a trade with no published side counted as a sale, which invents pressure the venue never reported; the side is optional in the read.
  it('adds what buyers and sellers took, and leaves a trade with no published side out of both', () => {
    const trades = [tradeOf(print('a', '10', '2')), tradeOf(print('b', '10', '3', 'sell')), tradeOf(print('c', '10', '7', null))];
    expect([takenBy(trades, 'buy', 'base'), takenBy(trades, 'sell', 'quote')].map(formatAmount)).toEqual(['2', '30']);
  });
});
