import { it, expect } from 'vitest';
import { explainNotices, why } from './notices.ts';
import { cafeBill } from './try.ts';

const request = {
  id: 'ask1',
  purchase: 'ask1',
  kind: 'ask',
  at: '1000',
  merchant: 'Corner Cafe',
  reason: 'bank.card_limit_exceeded',
  minor: '450',
  held: '0',
  charged: '0',
  returned: '0',
  review: '0',
  disputed: '0',
  deadline: '0',
  received: true,
  approved: false,
};
it('keeps the full requested amount and remedy in the last row for this purchase only', () => {
  const advice = { ...request, id: 'advice:ask1', kind: 'advice', reason: null };
  const [current, other] = explainNotices([advice, { ...advice, purchase: 'other', id: 'advice:other' }, request], false);
  expect(current).toMatchObject({ state: 'refused', repair: 'limit', minor: '450', purchase: 'ask1' });
  expect(other?.repair).toBe('none');
  expect(explainNotices([{ ...request, reason: 'bank.card_not_active' }], true)[0]?.repair).toBe('unfreeze');
  expect(explainNotices([{ ...request, reason: 'insufficient' }], false)[0]?.repair).toBe('fund');
  const full = { ...request, reason: 'bank.personal_transfer_daily_limit_exceeded' };
  expect(explainNotices([full], false)[0]?.description).toContain('24-hour');
  expect(why('leaving')).toContain('24-hour');
});
it('a lost trial response and a reload use the same bill only on this account and card', () => {
  const trial = cafeBill('one', 'card');
  expect(cafeBill('one', 'card')).toEqual(trial);
  expect(cafeBill('two', 'card').id).not.toBe(trial.id);
  expect(cafeBill('one', 'other').id).not.toBe(trial.id);
  expect(trial).toMatchObject({ minor: '450', category: '5812', shop: 'Corner Cafe' });
});
it('does not promise money back when a shop removed only the extra amount', () => {
  const corrected = { ...request, kind: 'refund', minor: '0', approved: null, reason: null };
  expect(explainNotices([corrected], false)[0]?.description).toContain('No refund was needed');
  expect(explainNotices([{ ...corrected, minor: '200' }], false)[0]?.description).toContain('Refunded to Spending');
});
