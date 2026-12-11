import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { DEFAULT_FEE_DISCOUNT_SCHEDULE, MAX_FEE_DISCOUNT_BPS, feeDiscountBps } from './staking.js';

const SEED = DEFAULT_FEE_DISCOUNT_SCHEDULE;

describe('staking — fee discount schedule', () => {
  it('caps an absurd stake at the policy ceiling', () => {
    const stake = amt(formatAmount(MAX_AMOUNT));
    expect(feeDiscountBps(stake, SEED)).toBeLessThan(10_000);
    expect(feeDiscountBps(stake, SEED)).toBeLessThanOrEqual(MAX_FEE_DISCOUNT_BPS);
  });
});
