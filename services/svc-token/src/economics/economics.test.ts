import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, MoneyError, formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { DEFAULT_FEE_DISCOUNT_SCHEDULE, MAX_FEE_DISCOUNT_BPS, feeDiscountBps } from './staking.js';

const WEI = 1n;













const SEED = DEFAULT_FEE_DISCOUNT_SCHEDULE;

describe('staking — fee discount schedule', () => {







  it('caps an absurd stake at the policy ceiling', () => {
    const stake = amt(formatAmount(MAX_AMOUNT));
    expect(feeDiscountBps(stake, SEED)).toBeLessThan(10_000);
    expect(feeDiscountBps(stake, SEED)).toBeLessThanOrEqual(MAX_FEE_DISCOUNT_BPS);
  });

  it('refuses a stake that does not fit the amount column', () => {
    expect(() => amt('100000000000000000000')).toThrow(MoneyError);
    expect(() => amt('100000000000000000000')).toThrow(/numeric\(38,18\)/);
  });

  it('rejects a negative stake', () => {
    expect(() => feeDiscountBps(-WEI, SEED)).toThrow(RangeError);
  });
});








