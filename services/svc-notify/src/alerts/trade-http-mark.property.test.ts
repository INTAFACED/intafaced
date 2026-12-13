import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { midDecimalString, priceFromTicker } from './trade-http-mark.js';

const price = fc
  .tuple(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.integer({ min: 0, max: 8 }), fc.bigInt({ min: 0n, max: 10n ** 8n - 1n }))
  .map(([int, places, digits]) => (places === 0 ? `${int}` : `${int}.${(digits % 10n ** BigInt(places)).toString().padStart(places, '0')}`))
  .filter((s) => /[1-9]/.test(s));

function units(s: string, scale: number): bigint {
  const [int, frac = ''] = s.split('.');
  return BigInt(`${int}${frac.padEnd(scale, '0')}`);
}

const places = (s: string) => (s.split('.')[1] ?? '').length;

describe('trade ticker mark: the exact mid of bid and ask (#10281)', () => {
  // Catches: a mid that drops the half tick of an odd bid + ask sum (dividing at the inputs' own scale, so 100 / 101 marks the
  // bid), or writes the mid with stray zeros. The fixed example cases only hold a few hand-picked prices; this checks any
  // scale and size against bigint arithmetic, so a rounding that happens to pass those examples still fails here.
  it('twice the mark is bid + ask, written without leading or trailing zeros, for any two positive prices', () => {
    fc.assert(
      fc.property(price, price, price, (bid, ask, last) => {
        const mid = midDecimalString(bid, ask);
        expect(mid).toMatch(/^(0|[1-9]\d*)(\.\d*[1-9])?$/);
        const scale = Math.max(places(bid), places(ask)) + 1;
        expect(places(mid!)).toBeLessThanOrEqual(scale);
        expect(2n * units(mid!, scale)).toBe(units(bid, scale) + units(ask, scale));
        expect(priceFromTicker({ bid, ask, last })).toEqual({ price: mid, quality: 'mid' });
      }),
      { includeErrorInReport: true },
    );
  });
});
