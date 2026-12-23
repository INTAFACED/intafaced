import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, MoneyError, formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import {
  DEFAULT_FEE_DISCOUNT_SCHEDULE,
  MAX_FEE_DISCOUNT_BPS,
  STAKE_TIERS,
  accessTierFor,
  feeDiscountBps,
  feeDiscountScheduleBlank,
  isUnlocked,
} from './staking.js';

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

  // Catches: a damaged schedule read as one nobody has set yet, so the stake is served as if all were well. The mint
  // test that noticed it left with #16684.
  it('takes only an empty object for a schedule that is not set, never a list or a number', () => {
    expect([null, {}, [], 5, 'x'].map(feeDiscountScheduleBlank)).toEqual([true, true, false, false, false]);
  });
});

describe('staking — the terms a person accepts', () => {
  // Catches: a term that locks for longer or shorter than it says, or records another weight. The recorded answers of
  // the terms door held these numbers, and that door left with #16684; every type and other test accepts any number.
  it('unlocks each term on its own day and keeps its weight', () => {
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    const terms = { flex: [0, 10_000], m3: [90, 15_000], m12: [365, 25_000] } as const;
    for (const tier of ['flex', 'm3', 'm12'] as const) {
      const [days, weight] = terms[tier];
      const end = start + days * 86_400_000;
      expect(isUnlocked(tier, new Date(start), new Date(end)), tier).toBe(true);
      if (days > 0) expect(isUnlocked(tier, new Date(start), new Date(end - 1)), tier).toBe(false);
      expect(STAKE_TIERS[tier].multiplierBps, tier).toBe(weight);
    }
  });

  // Catches: a stake just below 1,000 that counts as the first level. The proposal test that noticed it left with #16684.
  it('gives the first level at exactly 1,000 staked, not below', () => {
    expect(accessTierFor(amt('999.999999999999999999')).name).toBe('Base');
    expect(accessTierFor(amt('1000')).name).toBe('Initiate');
  });
});
