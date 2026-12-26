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
  parseUnboundedAmount,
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
    // Every run must exercise trimming, even when no generated amount ends in zero.
    expect(formatAmount(SCALE + SCALE / 4n)).toBe('1.25');
    fc.assert(
      fc.property(anyAmount(), (value) => {
        const text = formatAmount(value);

        expect(text).toMatch(/^-?\d+(\.\d*[1-9])?$/);
        expect(text).not.toBe('-0');
        expect(formatAmount(parseAmount(text))).toBe(text);
      }),
    );
  });

  // Catches: a faster way to read an amount that takes a text the pattern refuses, or makes another amount of it.
  it('reads exactly the texts the pattern allows, each as its own digits', () => {
    const meant = (input: string): Amount | null => {
      const [, sign, whole, frac = ''] = /^(-)?(\d+)(?:\.(\d+))?$/.exec(input.trim()) ?? [];
      if (whole === undefined || frac.length > DECIMALS) return null;
      const value = BigInt(whole) * SCALE + BigInt(frac.padEnd(DECIMALS, '0'));
      return sign ? -value : value;
    };
    const read = (input: string): Amount | null => {
      try {
        return parseUnboundedAmount(input);
      } catch (refusal) {
        expect(refusal).toBeInstanceOf(MoneyError);
        return null;
      }
    };
    const pieces = fc.constantFrom(
      '-',
      '+',
      '.',
      ',',
      ' ',
      '\n',
      '\u00a0',
      'e',
      'x',
      '_',
      '٣',
      '0',
      '00',
      '7',
      '123',
      '000000000000000000',
    );
    const text = fc.oneof(
      fc.array(pieces, { maxLength: 6 }).map((all) => all.join('')),
      fc.stringMatching(/^ ?-?\d{0,30}\.?\d{0,20} ?$/),
    );
    fc.assert(
      fc.property(text, (input) => {
        expect(read(input)).toBe(meant(input));
      }),
      { numRuns: 5_000 },
    );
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

describe('rounding is ordered and explicit', () => {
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
