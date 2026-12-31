import { expect, it } from 'vitest';
import { sum, times } from './words.ts';

// Catches: an amount that reads as another one. What is below a cent is written out and never rounded.
it.each([
  ['50', '$50'],
  ['1250.5', '$1,250.50'],
  ['49.999999', '$49.999999'],
  ['1000000', '$1,000,000'],
  ['0.10', '$0.10'],
  ['12.000000', '$12'],
])('%s reads as %s', (amount, words) => expect(sum(amount)).toBe(words));

it('what a signature allows at most is counted to the last unit', () => {
  expect(sum(times('49.999999', 12))).toBe('$599.999988');
  expect(sum(times('50', 3))).toBe('$150');
});
