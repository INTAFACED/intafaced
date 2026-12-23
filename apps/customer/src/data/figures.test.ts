import { describe, expect, it } from 'vitest';
import { num } from './figures';

// Catches: the same value drawn four ways on one screen, an amount of USDC under a dollar sign's rounding, a small holding
// read as 0, and a market shown by its venue's raw code.
describe('one number part', () => {
  it('writes money in cents and never reads some as none', () => {
    expect(['1234.5', '0', '-0.5', '0.004', '0.005'].map((v) => num.money(v))).toEqual(['$1,234.50', '$0.00', '−$0.50', '<$0.01', '$0.01']);
    expect(num.moneyChange('-0.001', '-0.1234')).toBe('−<$0.01 (−12.34%)');
    expect(['1234.5', '0.004', '0'].map((v) => num.cents(v))).toEqual(['1,234.50', '<0.01', '0.00']);
    expect(num.money(null)).toBe('—');
    expect(['0.61725', '0.000001', '-0.000001', '0.5', '0', '1.205', null].map(num.holdingUsd)).toEqual([
      '$0.6173',
      '<$0.0001',
      '−<$0.0001',
      '$0.50',
      '$0.00',
      '$1.21',
      '—',
    ]);
  });

  // Catches: the Money table rounding a balance up or displaying a tiny nonzero balance as zero.
  it('shows eight places at most for holdings unless that would erase the holding', () => {
    expect(['836.965650565', '58.72', '13.095918', '0.000000000000000001', '0', null].map(num.holdingAmount)).toEqual([
      '836.96565056',
      '58.72',
      '13.095918',
      '0.000000000000000001',
      '0',
      '—',
    ]);
    expect(num.exact('836.965650565')).toBe('836.965650565');
  });

  // Catches: a list rounding a balance up past what is held, or an order or receipt cut to six places; both are strings, so types pass it.
  it('cuts a coin amount down at six places in a list, and leaves the exact one alone', () => {
    expect(['0.1234569', '1.500000', '0.0000004', '0', '-2.1234567'].map((v) => num.coin(v))).toEqual([
      '0.123456',
      '1.5',
      '<0.000001',
      '0',
      '−2.123456',
    ]);
    expect(num.exact('1234.123456789012345678')).toBe('1,234.123456789012345678');
    expect(num.units('1500000', 6)).toBe('1.5');
    expect(num.units('1', 18)).toBe('0.000000000000000001');
    expect(num.asSent('1100.50')).toBe('1,100.50');
  });
});
