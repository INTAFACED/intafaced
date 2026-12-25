import { describe, expect, it } from 'vitest';
import type { Change } from '../plug.ts';
import { percent } from './format.ts';
import { shareOf, gainOf } from './made.ts';

const change = (over: Partial<Change> = {}): Change => ({
  from: '1000',
  to: '1000',
  deposits: '0',
  withdrawals: '0',
  trading: '0',
  coins: '0',
  funding: '0',
  fees: '0',
  ...over,
});

describe('shareOf', () => {
  // Catches: a screen dividing by `from` alone instead of adding positive deposits, turning a $10,000 deposit on a $100 account into a fake +100% return; types and lint miss it because every field is a valid Dec.
  it('computes exact gain and loss shares against the deposit-adjusted capital base', () => {
    expect(shareOf(change({ from: '1000', to: '1035', trading: '50', coins: '-10', funding: '-2', fees: '-3' }))).toBe('0.035');
    expect(shareOf(change({ from: '1000', to: '970', trading: '-25', fees: '-5' }))).toBe('-0.03');
    expect(shareOf(change({ from: '100', to: '10201', deposits: '10000', trading: '101' }))).toBe('0.01');
    expect(shareOf(change({ from: '0', to: '1020.5', deposits: '1000', trading: '20.5' }))).toBe('0.0205');
    // Withdrawals and negative deposits never shrink the capital base.
    expect(shareOf(change({ from: '1000', to: '550', withdrawals: '-500', deposits: '-100', trading: '50' }))).toBe('0.05');
  });

  // Catches: `Number(c.from)` treating a negative starting balance as truthy (flipping the return sign) or dividing by zero into Infinity/NaN; types allow any Dec string.
  it('returns null when the capital base is zero or negative', () => {
    expect(shareOf(change({ from: '0', to: '10', trading: '10' }))).toBeNull();
    expect(shareOf(change({ from: '-100', to: '-90', trading: '10' }))).toBeNull();
    expect(shareOf(change({ from: '-100', to: '-40', deposits: '50', trading: '10' }))).toBeNull();
  });

  // Catches: floating-point drift (`1.005 / 100` rounding down to `+1.00%` instead of `+1.01%`) and 53-bit precision loss on large balances; types accept stringified floats.
  it('preserves exact decimal precision without floating-point drift', () => {
    const half = shareOf(change({ from: '100', to: '101.005', trading: '1.005' }));
    expect(half).toBe('0.01005');
    expect(percent(half!)).toBe('+1.01%');

    const large = shareOf(change({ from: '100000000000000000', to: '200000000000000001', trading: '100000000000000001' }));
    expect(large).toBe('1.00000000000000001');
  });
});

// Catches: today's move of the market standing in for a missing personal result, or a tiny gain turning into exponent notation.
it('keeps the holding return exact and waits for both the value and the personal gain', () => {
  expect(gainOf('100.000001', '0.000001')).toBe('0.00000001');
  expect(gainOf('100000000000000001', '100000000000000000')).toBe('100000000000000000');
  expect(gainOf('0', '-10')).toBe('-1');
  expect(gainOf('7', '0')).toBe('0');
  expect(gainOf('1', '1')).toBeNull();
  expect(gainOf('7', null)).toBeNull();
  expect(gainOf(null, '1')).toBeNull();
});
