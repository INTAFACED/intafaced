import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MoneyError, MAX_AMOUNT, SCALE, formatAmount, parseAmount, proRata, sum, type Amount } from './money.js';

const anyAmount = (): fc.Arbitrary<Amount> => fc.bigInt({ min: -MAX_AMOUNT, max: MAX_AMOUNT });



describe('parse / format are exact inverses', () => {


  it('strips trailing zeros from a fraction, on both signs', () => {
    const cases: Array<[Amount, string]> = [
      [SCALE + SCALE / 2n, '1.5'],
      [-(SCALE + SCALE / 2n), '-1.5'],
      [SCALE / 10n, '0.1'],
      [120n, '0.00000000000000012'],
      [MAX_AMOUNT - 9n, '99999999999999999999.99999999999999999'],
    ];
    for (const [value, text] of cases) expect(formatAmount(value)).toBe(text);
    expect(formatAmount(parseAmount('1.50'))).toBe('1.5');
  });

});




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
