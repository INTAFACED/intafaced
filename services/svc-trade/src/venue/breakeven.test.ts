import { describe, expect, it } from 'vitest';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { feeAdjustedBreakeven } from './breakeven.js';

const a = parseAmount;

describe('feeAdjustedBreakeven (#11070), against hand-worked examples', () => {
  const common = { size: a('2'), entryPrice: a('3000'), openingFees: a('3.3'), closeFeeBps: a('5.5'), tick: a('0.01') };

  it('a long: P = (E·Q + F) / (Q·(1 − r)) = 6003.3 / 1.9989 = 3003.30181…, its stop rounded up to 5 figures: 3003.4', () => {
    const be = feeAdjustedBreakeven({ ...common, side: 'long' });
    expect(be.exact).toBe(a('3003.301815998799339637'));
    expect(be.price).toBe(a('3003.4'));
  });

  it('a short: P = (E·Q − F) / (Q·(1 + r)) = 5996.7 / 2.0011 = 2996.70181…, its stop rounded down to 5 figures: 2996.7', () => {
    const be = feeAdjustedBreakeven({ ...common, side: 'short' });
    expect(be.exact).toBe(a('2996.701814002298735695'));
    expect(be.price).toBe(a('2996.7'));
  });

  it('with no fees, breakeven is the entry; below 1, five significant figures keep more places', () => {
    expect(feeAdjustedBreakeven({ ...common, side: 'long', openingFees: ZERO, closeFeeBps: ZERO }).price).toBe(a('3000'));
    const small = feeAdjustedBreakeven({
      side: 'long',
      size: a('1000'),
      entryPrice: a('0.123456'),
      openingFees: a('0.05'),
      closeFeeBps: a('4.5'),
      tick: a('0.000001'),
    });
    expect(small.price).toBe(a('0.12357'));
  });

  it('refuses what has no breakeven: no size, a rate of 100% or more, a short whose fees exceed its value', () => {
    expect(() => feeAdjustedBreakeven({ ...common, side: 'long', size: ZERO })).toThrow(RangeError);
    expect(() => feeAdjustedBreakeven({ ...common, side: 'long', closeFeeBps: a('10000') })).toThrow(RangeError);
    expect(() => feeAdjustedBreakeven({ ...common, side: 'short', openingFees: a('6000') })).toThrow(RangeError);
  });
});
