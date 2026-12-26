import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { splitBuilderFee } from './builder-fee.js';

const to = (...parts: number[]) => parts.map((perHundredThousand, n) => ({ address: `0x${String(n + 1).repeat(40)}`, perHundredThousand }));
const split = (fee: string, ...parts: number[]) => {
  const { kept, given } = splitBuilderFee(parseAmount(fee), to(...parts));
  return [formatAmount(kept), ...given.map((one) => formatAmount(one.amount))];
};

describe('what one fee brings to whom', () => {
  // Catches: a leader credited with less than the venue pays, or our books off by a digit.
  it('is what the exchange credited for half of four fees on its test network on 24 December 2026: 0.199633, not 0.199632', () => {
    const half = to(50_000);
    const given = ['0.099834', '0.099811', '0.099822', '0.099799'].map((fee) => splitBuilderFee(parseAmount(fee), half).given[0]!.amount);
    expect(formatAmount(given.reduce((sum, one) => sum + one))).toBe('0.199633');
  });

  it('a part is rounded down to a hundred-millionth, and the rest stays ours', () => {
    expect(split('0.25', 60_000)).toEqual(['0.1', '0.15']);
    expect(split('0.000001', 33_333, 33_333)).toEqual(['0.00000034', '0.00000033', '0.00000033']);
    expect(split('0.65')).toEqual(['0.65']);
    expect(splitBuilderFee(parseAmount('0.65'), undefined)).toEqual({ kept: parseAmount('0.65'), given: [] });
  });

  it('however a fee is split, the parts add up to it, nobody gets more than their part, and we always keep something', () => {
    let seed = 7;
    const next = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    for (let n = 0; n < 5_000; n += 1) {
      const fee = BigInt(1 + next(50_000_000)) * 10n ** 12n;
      const shares = to(...Array.from({ length: next(6) }, () => 1 + next(19_999)));
      const { kept, given } = splitBuilderFee(fee, shares);
      expect(given.reduce((sum, one) => sum + one.amount, kept)).toBe(fee);
      expect(kept).toBeGreaterThan(0n);
      given.forEach((one, i) => expect(one.amount * 100_000n).toBeLessThanOrEqual(fee * BigInt(shares[i]!.perHundredThousand)));
    }
  });
});
