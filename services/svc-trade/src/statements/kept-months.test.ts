import { describe, expect, it } from 'vitest';
import { goesOn, KeptMonthError } from './kept-months.js';
import { month, OCTOBER, OPENING } from './kept-months.testkit.js';

const nothing = { opening: OPENING, months: [] };
const JANUARY = new Date('2027-01-01T00:00:00.000Z');
const code = (work: () => unknown) => {
  try {
    return work();
  } catch (error) {
    return error instanceof KeptMonthError ? error.code : error;
  }
};

describe('a kept month', () => {
  // Catches: an old month told anew, two months that don't meet to the cent, or one counted from another beginning kept beside them.
  it('goes on from the one before it to the cent, and never changes one that stands', () => {
    const november = month(['2026-11', '105.25', '-1.5']);
    const december = month(['2026-12', '103.75', '2']);
    expect(goesOn(nothing, [OCTOBER, november, december], JANUARY)).toEqual([OCTOBER, november, december]);
    const stands = { opening: OPENING, months: [OCTOBER] };
    expect(goesOn(stands, [month(['2026-10', '100', '9'], { from: OPENING.at }), november], JANUARY)).toEqual([november]);
    expect(goesOn(stands, [month(['2026-11', '105.26', '1']), december], JANUARY)).toEqual([]);
    expect(goesOn(stands, [{ ...november, from: '2026-10-31T22:00:00.000Z' }], JANUARY)).toEqual([]);
    expect(goesOn(stands, [december], JANUARY)).toEqual([]);
  });

  // Catches: a month kept while it still runs (by the server's clock, whatever a device's says), or one whose lines don't come to its end.
  it('is over, and its lines come to its end', () => {
    const december = month(['2026-12', '100', '2']);
    const from = { opening: { ...OPENING, at: december.from }, months: [] };
    expect(code(() => goesOn(from, [december], new Date(JANUARY.getTime() - 1)))).toBe('trade.month_not_over');
    expect(code(() => goesOn(from, [{ ...december, to: '2027-01-01T00:00:01.000Z' }], JANUARY))).toBe('trade.month_not_over');
    expect(code(() => goesOn(from, [{ ...december, fees: '-0.01' }], JANUARY))).toBe('trade.month_does_not_add_up');
    expect(goesOn(from, [december], JANUARY)).toEqual([december]);
    const saved = { ...december, savings: '0.89', end: '102.89' };
    expect(goesOn(from, [saved], JANUARY)).toEqual([saved]);
    expect(code(() => goesOn(from, [{ ...saved, savings: '0.88' }], JANUARY))).toBe('trade.month_does_not_add_up');
  });
});
