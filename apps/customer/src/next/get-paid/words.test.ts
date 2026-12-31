import { expect, it } from 'vitest';
import type { Purchase } from '@intafaced/get-paid-contract';
import { nextSays, paymentSays, standing, sum, times } from './words.ts';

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
  const next = (one: typeof later | typeof agreed) => nextSays({ asks: null, payments: [one] });
  expect([next(later), next(agreed)]).toEqual([paymentSays(later), 'Goes by itself']);
  // Nor one that they signed for more than it costs now.
  expect(nextSays({ asks: 'cheaper', payments: [agreed] })).toBe('Goes once you have signed the lower price');
});

// Catches: somebody who signed more than it costs now, waits for a payment that never goes, and is put out.
it('a lower price that has to be signed first is what somebody reads, before its day and on it', () => {
  const at = '2099-01-08T05:00:00.000Z';
  const one: Purchase = {
    id: 'a',
    code: 'abcdefghijkl',
    title: 'Alpha',
    kind: 'member',
    leader: { handle: 'maya', since: at, wallet: `0x${'2'.repeat(40)}`, trading: null },
    amount: '30',
    every: 'month',
    state: 'on',
    paidUntil: at,
    outAt: null,
    next: { at, amount: '30', soon: false },
    asks: 'cheaper',
    off: '0',
    seat: { chat: 'telegram', title: 'Alpha', state: 'in', door: null },
    payments: [],
    address: null,
    can: ['renew'],
    createdAt: at,
  };
  expect(standing(one)).toMatch(/^You’re a member\. It costs less now, \$30\. Sign the lower price before /);
  const due = { ...one, state: 'short' as const, next: null, outAt: at };
  expect(standing(due)).toMatch(/^It costs less now, \$30\. Nothing goes until you have signed the lower price\. You stay in until /);
  expect(standing({ ...due, asks: null })).toContain('isn’t paid yet');
});
