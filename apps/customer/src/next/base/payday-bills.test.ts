import { expect, it } from 'vitest';
import { billsForReview } from './payday-bills.ts';
import type { DueBill, PaydayPlan } from '../plug/payday.ts';
import type { Bill, Known } from '../plug.ts';
const dueAt = '2027-01-08T00:00:00.000Z';
const at = Date.parse('2027-01-06T01:00:00Z');
const rent = { id: 'a', name: 'Rent', amount: '500', dueAt, receipt: null };
const base: Known<readonly Bill[]> = { is: 'known', at, value: [{ ...rent, dueAt: Date.parse(dueAt), dueDays: 2 }] };
function review(stage: DueBill['stage'], is: 'known' | 'old' = 'known') {
  const plan: Known<PaydayPlan> = { is, at, value: { weekly: true, rule: null, moves: [], bills: [{ ...rent, stage }] } };
  return billsForReview(base, plan, at);
}
it('names a dated bill once in order review and leaves it out only for a current reserve', () => {
  for (const stage of ['waiting', 'checking', 'cancelling'] as const)
    expect(review(stage)).toMatchObject({ value: [{ name: 'Rent', dueDays: 2, locked: false }] });
  expect(review('reserved')).toMatchObject({ value: [{ name: 'Rent', locked: true }] });
  expect(review('reserved', 'old')).toMatchObject({ value: [{ name: 'Rent', locked: false }] });
  expect(review('cancelled')).toEqual(base);
});
