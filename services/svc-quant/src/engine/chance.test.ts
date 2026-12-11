import { describe, expect, it } from 'vitest';
import { controlPValue, deflatedSharpe, expectedMaxSharpe, holm, normalCdf, normalInverse, pText } from './chance.js';

describe('the chance statistics (J-algo-dev-02 #8)', () => {
  // Catches: Holm's step-down applied without its running maximum or above 1, so a corrected p-value falls below an earlier one; plain number arithmetic no type sees.
  it('Holm-corrects p-values in the order given, each at least the one before it in rank and none over 1', () => {
    expect(holm([0.01, 0.04, 0.03]).map(pText)).toEqual(['0.0300', '0.0600', '0.0600']);
    expect(holm([0.5, 0.6]).map(pText)).toEqual(['1.0000', '1.0000']);
  });

  // Catches: a wrong coefficient in the normal approximations or luck expected from a single trial, which would skew every deflated Sharpe silently.
  it('reads the normal distribution both ways and expects no luck from a single trial', () => {
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 6);
    expect(normalInverse(0.975)).toBeCloseTo(1.959964, 5);
    expect(expectedMaxSharpe(1, 100)).toBe(0);
    // More trials, more luck to beat; more bars, less.
    expect(expectedMaxSharpe(20, 100)).toBeGreaterThan(expectedMaxSharpe(5, 100));
    expect(expectedMaxSharpe(20, 400)).toBeLessThan(expectedMaxSharpe(20, 100));
  });

  // Catches: a control that ties the run counted as beaten, or a p-value rounded down, either of which makes chance look like skill.
  it('gives a skill-less Sharpe a p-value of one half, and counts a control that matched the run as beating it', () => {
    expect(deflatedSharpe({ sharpe: 0, skew: 0, kurtosis: 3, bars: 50 }, 1).pValue).toBeCloseTo(0.5, 6);
    expect(controlPValue('1', ['1', '0', '2', null])).toBe((1 + 3) / 5);
    expect(controlPValue(null, ['5'])).toBe(1);
    // A p-value is rounded up, never down, so rounding cannot make a result look less like chance.
    expect(pText(0.04991)).toBe('0.0500');
  });
});
