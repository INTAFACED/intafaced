import { expect, it } from 'vitest';
import { billsForReview, dailyWinPrompt, payable, matchesPayday } from './payday-bills.ts';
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
  for (const stage of ['checking', 'cancelling'] as const) {
    expect(review(stage)).toEqual(base);
    expect(
      billsForReview(
        { ...base, value: [] },
        { is: 'known', at, value: { weekly: true, rule: null, moves: [], bills: [{ ...rent, stage }] } },
        at,
      ),
    ).toMatchObject({ value: [] });
  }
  expect(review('waiting')).toMatchObject({ value: [{ id: 'dated:a', name: 'Rent', dueDays: 2, locked: false }] });
  expect(review('reserved')).toMatchObject({ value: [{ name: 'Rent', locked: true }] });
  expect(review('reserved', 'old')).toMatchObject({ value: [{ name: 'Rent', locked: false }] });
  expect(review('cancelled')).toEqual(base);
});

// Catches: a reminder that is covered already asked for a second time, while the bank only checks or cancels the bill of the same name.
it.each(['checking', 'cancelling'] as const)('a bill that is %s never takes the place or the lock of their own reminder', (stage) => {
  const own: Known<readonly Bill[]> = { ...base, value: [{ ...base.value[0]!, id: 'mine', locked: true }] };
  const plan: Known<PaydayPlan> = { is: 'known', at, value: { weekly: true, rule: null, moves: [], bills: [{ ...rent, stage }] } };
  expect(billsForReview(own, plan, at)).toEqual(own);
});

it('allows one smaller payday for this owner only and never treats a stale limit as spendable', () => {
  const room = { is: 'known' as const, value: { to: 'spending' as const, most: '23.05' }, at };
  const plan: PaydayPlan = {
    weekly: true,
    rule: { earnings: 'share', weekday: 'friday', cap: '25', nextRunAt: dueAt },
    moves: [{ moveKey: 'week', amount: '51', status: 'prepared', source: 'rule', owner: 'Alice', venueNonce: null }],
  };
  expect(payable('51', room)).toBe('23.05');
  expect(payable('10', room)).toBe('10');
  expect(payable('51', { ...room, is: 'old' })).toBeNull();
  expect(payable('51', { ...room, value: { ...room.value, to: 'wallet' } })).toBeNull();
  expect(payable('51', { ...room, value: { ...room.value, most: null } })).toBeNull();
  expect(matchesPayday(plan, 'week', 'alice', '23.05')).toBe(true);
  expect(matchesPayday(plan, 'week', 'alice', '51.01')).toBe(false);
  expect(matchesPayday(plan, 'week', 'bob', '23.05')).toBe(false);
  expect(matchesPayday(plan, 'week', 'alice', '0')).toBe(false);
});

it('leaves a win to Friday even while paused and keeps daily offers for a bills-only account', () => {
  const value = { weekly: true, rule: null, moves: [] };
  const plan = { is: 'known' as const, at, value };
  expect(dailyWinPrompt(plan)).toBe(true);
  expect(dailyWinPrompt({ is: 'loading' })).toBe('loading');
  expect(dailyWinPrompt({ ...plan, is: 'old' })).toBe(false);
  expect(dailyWinPrompt({ is: 'unknown', why: 'No answer' })).toBe(false);
  for (const earnings of ['share', 'fixed', 'paused', 'legacy']) {
    const rule = { earnings, weekday: 'friday', cap: '25', nextRunAt: dueAt };
    expect(dailyWinPrompt({ ...plan, value: { ...value, rule } })).toBe(earnings === 'legacy');
    expect(dailyWinPrompt({ ...plan, value: { ...value, rule, weekly: false } })).toBe(true);
  }
});
