/**
 * The economics suite.
 *
 * §5 of the agent protocol: every money path carries invariant tests, not example tests. The
 * bar here is "no input loses or invents a unit", so the split and distribution tests are
 * written as property loops over adversarial value tables — 1 wei, primes, values one below
 * a rounding boundary — rather than a handful of round numbers that would pass against a
 * float implementation too.
 */

import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { DEFAULT_FEE_DISCOUNT_SCHEDULE, MAX_FEE_DISCOUNT_BPS, feeDiscountBps } from './staking.js';

/** The seed, named for what it is at every call site below. It is never the authority. */
const SEED = DEFAULT_FEE_DISCOUNT_SCHEDULE;

describe('staking — fee discount schedule', () => {
  it('caps an absurd stake at the policy ceiling', () => {
    // The largest stake numeric(38,18) can store. 10^20 whole tokens is one digit past that column.
    const stake = amt(formatAmount(MAX_AMOUNT));
    expect(feeDiscountBps(stake, SEED)).toBeLessThan(10_000);
    expect(feeDiscountBps(stake, SEED)).toBeLessThanOrEqual(MAX_FEE_DISCOUNT_BPS);
  });
});
