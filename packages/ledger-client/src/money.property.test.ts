import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  DECIMALS,
  MAX_AMOUNT,
  SCALE,
  div,
  formatAmount,
  mul,
  mulBps,
  parseAmount,
  proRata,
  sum,
  type Amount,
} from './money.js';

const anyAmount = (): fc.Arbitrary<Amount> => fc.bigInt({ min: -MAX_AMOUNT, max: MAX_AMOUNT });

const positiveAmount = (): fc.Arbitrary<Amount> => fc.bigInt({ min: 0n, max: MAX_AMOUNT });

const weights = (): fc.Arbitrary<Amount[]> =>
  fc
    .array(fc.oneof({ arbitrary: fc.constant(0n), weight: 1 }, { arbitrary: fc.bigInt({ min: 1n, max: 10n ** 24n }), weight: 2 }), {
      minLength: 1,
      maxLength: 40,
    })
    .map((w) => (sum(w) > 0n ? w : [1n, ...w.slice(1)]));

describe('parse / format are exact inverses', () => {
  it('format then parse returns the original amount, for every amount', () => {
    fc.assert(
      fc.property(anyAmount(), (value) => {
        expect(parseAmount(formatAmount(value))).toBe(value);
      }),
    );
  });

  it('emits a canonical string — no trailing zeros, no "-0", no exponent', () => {
    fc.assert(
      fc.property(anyAmount(), (value) => {
        const text = formatAmount(value);

        expect(text).toMatch(/^-?\d+(\.\d*[1-9])?$/);
        expect(text).not.toBe('-0');
        expect(formatAmount(parseAmount(text))).toBe(text);
      }),
    );
  });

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

  it('never silently truncates precision it cannot carry', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\d{1,4}$/), fc.integer({ min: DECIMALS + 1, max: DECIMALS + 12 }), (whole, places) => {
        const tooPrecise = `${whole}.${'0'.repeat(places - 1)}1`;
        expect(() => parseAmount(tooPrecise)).toThrow(MoneyError);
      }),
    );
  });
});

describe('additive structure', () => {
  it('sum is exact regardless of magnitude spread', () => {
    fc.assert(
      fc.property(fc.array(anyAmount(), { minLength: 1, maxLength: 60 }), (amounts) => {
        let expected = 0n;
        for (const a of amounts) expected += a;
        expect(sum(amounts)).toBe(expected);
      }),
    );
  });
});

describe('rounding is ordered and explicit', () => {
  it('floor <= half-up <= ceil, for multiplication', () => {
    fc.assert(
      fc.property(anyAmount(), anyAmount(), (a, b) => {
        const floor = mul(a, b, 'floor');
        const half = mul(a, b, 'half-up');
        const ceil = mul(a, b, 'ceil');

        expect(floor <= half).toBe(true);
        expect(half <= ceil).toBe(true);
        expect(ceil - floor <= 1n).toBe(true);
      }),
    );
  });

  it('floor <= half-up <= ceil, for division', () => {
    fc.assert(
      fc.property(
        anyAmount(),
        anyAmount().filter((b) => b !== 0n),
        (a, b) => {
          const floor = div(a, b, 'floor');
          const ceil = div(a, b, 'ceil');
          const half = div(a, b, 'half-up');

          expect(floor <= half).toBe(true);
          expect(half <= ceil).toBe(true);
          expect(ceil - floor <= 1n).toBe(true);
        },
      ),
    );
  });

  it('half-up rounds a true half AWAY FROM ZERO, on both signs', () => {
    const HALF: Amount = SCALE / 2n;

    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 20n }), (k) => {
        const odd = k % 2n === 0n ? k + 1n : k;

        const posFloor = mul(odd, HALF, 'floor');
        const posCeil = mul(odd, HALF, 'ceil');
        const posHalf = mul(odd, HALF, 'half-up');

        expect(posCeil - posFloor).toBe(1n);
        expect(posHalf).toBe(posCeil);

        const negFloor = mul(-odd, HALF, 'floor');
        const negCeil = mul(-odd, HALF, 'ceil');
        const negHalf = mul(-odd, HALF, 'half-up');

        expect(negCeil - negFloor).toBe(1n);
        expect(negHalf).toBe(negFloor);
      }),
    );
  });

  it('floor and ceil bracket the exact rational value of a product', () => {
    fc.assert(
      fc.property(anyAmount(), anyAmount(), (a, b) => {
        const exactNumerator = a * b;
        const floor = mul(a, b, 'floor');
        const ceil = mul(a, b, 'ceil');

        expect(floor * SCALE <= exactNumerator).toBe(true);
        expect(exactNumerator <= ceil * SCALE).toBe(true);
      }),
    );
  });
});

describe('mulBps — the fee rule the house cannot lose money to', () => {
  it('a fee at or below 100% never exceeds the amount it is taken from', () => {
    fc.assert(
      fc.property(positiveAmount(), fc.integer({ min: 0, max: 10_000 }), (amount, bps) => {
        const fee = mulBps(amount, bps, 'ceil');
        expect(fee >= 0n).toBe(true);
        expect(fee <= amount + 1n).toBe(true);
      }),
    );
  });

  it('ceil never credits a user less than floor, and they differ by at most a unit', () => {
    fc.assert(
      fc.property(positiveAmount(), fc.integer({ min: 0, max: 100_000 }), (amount, bps) => {
        const floor = mulBps(amount, bps, 'floor');
        const ceil = mulBps(amount, bps, 'ceil');
        expect(floor <= ceil).toBe(true);
        expect(ceil - floor <= 1n).toBe(true);
      }),
    );
  });

  it('actually rounds the way the caller asked, whenever it is inexact', () => {
    fc.assert(
      fc.property(positiveAmount(), fc.integer({ min: 1, max: 100_000 }), (amount, bps) => {
        const inexact = (amount * BigInt(bps)) % 10_000n !== 0n;
        fc.pre(inexact);

        expect(mulBps(amount, bps, 'ceil') - mulBps(amount, bps, 'floor')).toBe(1n);
      }),
    );
  });

  it('a zero rate is always exactly zero — no dust invented from nothing', () => {
    fc.assert(
      fc.property(positiveAmount(), (amount) => {
        expect(mulBps(amount, 0, 'ceil')).toBe(0n);
        expect(mulBps(amount, 0, 'floor')).toBe(0n);
      }),
    );
  });
});

describe('proRata — the conservation law', () => {
  it('shares sum to exactly the total, for every split', () => {
    fc.assert(
      fc.property(anyAmount(), weights(), (total, w) => {
        const shares = proRata(total, w);
        expect(sum(shares)).toBe(total);
      }),
    );
  });

  it('returns exactly one share per weight', () => {
    fc.assert(
      fc.property(anyAmount(), weights(), (total, w) => {
        expect(proRata(total, w).length).toBe(w.length);
      }),
    );
  });

  it('pays a zero weight exactly zero, on a total of either sign', () => {
    fc.assert(
      fc.property(anyAmount(), weights(), (total, w) => {
        const shares = proRata(total, w);
        w.forEach((weight, i) => {
          if (weight === 0n) expect(shares[i]).toBe(0n);
        });
      }),
    );
  });

  it('no share is off its exact entitlement by more than one unit', () => {
    fc.assert(
      fc.property(anyAmount(), weights(), (total, w) => {
        const totalWeight = sum(w);
        const shares = proRata(total, w);

        shares.forEach((share, i) => {
          const exact = (total * (w[i] ?? 0n)) / totalWeight;
          const delta = share - exact;
          expect(delta >= -1n && delta <= 1n).toBe(true);
        });
      }),
    );
  });

  it('hands the leftover units to the largest remainders, not the smallest', () => {
    fc.assert(
      fc.property(anyAmount(), weights(), (total, w) => {
        const totalWeight = sum(w);
        const shares = proRata(total, w);
        const abs = (v: bigint) => (v < 0n ? -v : v);

        const rows = w.map((weight, i) => ({
          remainder: abs((total * weight) % totalWeight),
          dust: abs((shares[i] ?? 0n) - (total * weight) / totalWeight),
        }));

        for (const a of rows) {
          for (const b of rows) {
            if (a.remainder > b.remainder) {
              expect(a.dust >= b.dust).toBe(true);
            }
          }
        }
      }),
      { numRuns: 60 },
    );
  });

  it('gives a larger weight no less than a smaller one', () => {
    fc.assert(
      fc.property(positiveAmount(), weights(), (total, w) => {
        const shares = proRata(total, w);
        const pairs = w.map((weight, i) => ({ weight, share: shares[i] ?? 0n }));
        pairs.sort((a, b) => (a.weight === b.weight ? 0 : a.weight < b.weight ? -1 : 1));

        for (let i = 1; i < pairs.length; i++) {
          expect((pairs[i]?.share ?? 0n) >= (pairs[i - 1]?.share ?? 0n) - 1n).toBe(true);
        }
      }),
    );
  });

  it('splits a zero total into nothing at all', () => {
    fc.assert(
      fc.property(weights(), (w) => {
        expect(proRata(0n, w).every((s) => s === 0n)).toBe(true);
      }),
    );
  });

  it('refuses a non-positive total weight rather than dividing by zero', () => {
    fc.assert(
      fc.property(anyAmount(), fc.array(fc.bigInt({ min: -(10n ** 12n), max: 0n }), { minLength: 1, maxLength: 10 }), (total, w) => {
        expect(() => proRata(total, w)).toThrow();
      }),
    );
  });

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
