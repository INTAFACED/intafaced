import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { parseScale36 } from '../algo/algo-result.js';
import { orderFillTotals } from './order-fill-totals.js';

const amt = parseAmount;

describe('orderFillTotals (#11610)', () => {
  it('CumQty is what filled, LeavesQty what is left, AvgPx the notional over CumQty', () => {
    // 1 at 100 and 1 at 101 of an order for 3.
    expect(orderFillTotals(amt('3'), amt('2'), parseScale36('201'))).toEqual({ cumQty: '2', leavesQty: '1', avgPx: '100.5' });
  });

  it('a fully filled order leaves 0', () => {
    expect(orderFillTotals(amt('1.5'), amt('1.5'), parseScale36('150.375'))).toEqual({
      cumQty: '1.5',
      leavesQty: '0',
      avgPx: '100.25',
    });
  });

  it('an average that does not divide exactly rounds half-up at 18 places', () => {
    // 1 at 1 and 2 at 2: 5 / 3.
    expect(orderFillTotals(amt('3'), amt('3'), parseScale36('5'))?.avgPx).toBe('1.666666666666666667');
    // 1 at 1 and 2 at 0: 1 / 3.
    expect(orderFillTotals(amt('3'), amt('3'), parseScale36('1'))?.avgPx).toBe('0.333333333333333333');
  });

  it('refuses totals that would be false: nothing filled, or more filled than ordered', () => {
    expect(orderFillTotals(amt('1'), 0n, 0n)).toBeNull();
    expect(orderFillTotals(amt('1'), amt('1.0001'), parseScale36('100.01'))).toBeNull();
  });
});
