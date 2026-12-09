import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MoneyError, MAX_AMOUNT, proRata, sum, type Amount } from './money.js';

/**
 * THE MONEY PRIMITIVES, ARGUED WITH INSTEAD OF SAMPLED.
 *
 * `money.test.ts` is example-based and stays that way — it pins the cases a
 * human decided were interesting, and it reads as documentation. This file asks
 * a different question: not "does 0.1 + 0.2 work" but "is there ANY pair of
 * amounts for which it does not".
 *
 * Every property here is a claim the rest of the platform already relies on.
 * `proRata` is used for staking rewards and PPLNS payouts, and its doc comment
 * promises the shares "always sum back to exactly `total` — the ledger will not
 * accept anything less". That is a universally quantified statement about an
 * algorithm with a dust-distribution loop and a sort, and no fixed set of
 * examples can establish it. A counterexample here is money that was created or
 * destroyed by a rounding path.
 *
 * Scope: pure arithmetic in `money.ts`. No balance is touched, no recipe is
 * called, nothing moves. This is the layer everything above it assumes is right.
 */

/**
 * Amounts across the range the book actually holds.
 *
 * `numeric(38,18)` gives 20 integer digits. The generator stops at the
 * largest scaled unit that column can store. 10^38 scaled is 10^20 exactly,
 * one integer digit past the column, and parseAmount refuses it.
 */
const anyAmount = (): fc.Arbitrary<Amount> => fc.bigInt({ min: -MAX_AMOUNT, max: MAX_AMOUNT });

describe('proRata — the conservation law', () => {
  it('refuses a negative individual weight even when the total weight stays positive', () => {
    fc.assert(
      fc.property(
        anyAmount(),
        fc.bigInt({ min: 1n, max: 10n ** 18n }),
        fc.bigInt({ min: -(10n ** 18n), max: -1n }),
        fc.array(fc.bigInt({ min: 0n, max: 10n ** 18n }), { minLength: 0, maxLength: 8 }),
        (total, positive, negative, rest) => {
          const cover = positive > -negative ? positive : -negative + 1n;
          const w = [cover, negative, ...rest];
          expect(sum(w) > 0n).toBe(true);
          expect(() => proRata(total, w)).toThrow(MoneyError);
        },
      ),
    );
  });
});
