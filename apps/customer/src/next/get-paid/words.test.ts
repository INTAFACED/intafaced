import { expect, it } from 'vitest';
import { nextSays, paymentSays, sum, times } from './words.ts';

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

// Catches: a month that nobody has agreed to yet and that reads as settled, on the pay page and in the row of what comes next.
it('a later month says that it is still being checked until somebody has agreed to it', () => {
  const later = { state: 'planned', why: 'paused', final: false } as const;
  const agreed = { ...later, why: null };
  expect(paymentSays(later)).toBe('Still being checked. Nothing leaves before that');
  expect(paymentSays(agreed)).toBe('Signed for that day');
  const next = (one: typeof later | typeof agreed) => nextSays({ payments: [one] });
  expect([next(later), next(agreed)]).toEqual([paymentSays(later), 'Goes by itself']);
});
