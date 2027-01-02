import { describe, expect, it } from 'vitest';
import type { DueBill } from '../plug/payday.ts';
import { billSays, billTime, missedBill, sameMiss } from './bill-goes.ts';
import { billGoes } from './bill-due.ts';

const now = Date.parse('2027-01-05T12:00:00Z'),
  HOUR = 3_600_000,
  iso = (ms: number): string => new Date(ms).toISOString(),
  bill = (more: Partial<DueBill> = {}): DueBill => ({
    id: 'b',
    name: 'Rent',
    amount: '800',
    dueAt: iso(now + 2 * HOUR),
    stage: 'reserved',
    receipt: null,
    ...more,
  }),
  order = (more: object = {}) => ({ stage: 'reserved' as const, dueMs: String(now + 2 * HOUR), ...more }),
  NEW = { leavesAt: iso(now + 24 * HOUR) },
  LEAVES = /it can leave from|New recipient|goes as soon/;

// Catches: "Leaves tomorrow" of a bill that the freeze holds back, or that waits for the person themselves.
describe('a bill to somebody new and a freeze', () => {
  it('leaves on its later day while the account is open', () => {
    expect(billGoes(bill(NEW), now)).toMatchObject({ is: 'leaves', from: now + 24 * HOUR, wait: 'new' });
    expect(billSays(bill(NEW), now)).toMatch(LEAVES);
    expect(billSays(order({ leavesMs: String(now + 24 * HOUR) }), now)).toMatch(LEAVES);
  });
  it.each([
    ['the bill says so', { pause: 'paused' }, false],
    ['the account says so first', {}, true],
    ['the bank says why', { wait: { reason: 'frozen' as const } }, false],
  ])('names no day while the account is frozen: %s', (_, more, frozen) => {
    for (const one of [bill({ ...NEW, ...more }), order({ leavesMs: String(now + 24 * HOUR), ...more })]) {
      expect(billGoes(one, now, frozen)).toEqual({ is: 'paused', due: false });
      expect(billSays(one, now, frozen)).toMatch(/frozen/);
      expect(billSays(one, now, frozen)).not.toMatch(LEAVES);
    }
  });
  it('names no day once it was missed, and none while nobody can say whether the account is frozen', () => {
    const missed = bill({ ...NEW, pause: '1798848000000' });
    expect(billGoes(missed, now)).toEqual({ is: 'asks', freeze: '1798848000000', later: true });
    expect(billSays(missed, now)).toMatch(/^Not paid.*You decide/);
    expect(billGoes(bill({ ...NEW, pause: 'unknown' }), now)).toEqual({ is: 'unsure' });
    for (const pause of ['1798848000000', 'unknown', 'anything new']) expect(billSays(bill({ ...NEW, pause }), now)).not.toMatch(LEAVES);
  });
});
// Catches: "may have been paid already" of a bill that is due next month, and a missed one that nobody is asked about any more.
describe('a bill whose money can’t be looked at right now', () => {
  const checking = (more: Partial<DueBill> = {}) => bill({ stage: 'checking', ...more });
  it('may have been paid only once its time has come', () => {
    expect(billGoes(checking({ dueAt: iso(now + 720 * HOUR) }), now)).toMatchObject({ is: 'leaves', set: null });
    expect(billSays(checking({ dueAt: iso(now + 720 * HOUR) }), now)).not.toMatch(/paid already/);
    expect(billGoes(checking({ dueAt: iso(now - HOUR) }), now)).toEqual({ is: 'going' });
    expect(billGoes(checking({ dueAt: iso(now - HOUR) }), now, true)).toEqual({ is: 'going' });
  });
  it('still asks about one that was missed, and still says that one is paused', () => {
    expect(billGoes(checking({ dueAt: iso(now - HOUR), pause: '5' }), now).is).toBe('asks');
    expect(billGoes(checking({ dueAt: iso(now - HOUR), pause: 'paused' }), now)).toEqual({ is: 'paused', due: true });
  });
});
it('says why one still waits, and from when only where the bank named it', () => {
  const fromMs = String(now + 5 * HOUR),
    waiting = (more: Partial<DueBill>) => billSays(bill({ stage: 'waiting', ...more }), now);
  expect(waiting({ wait: { reason: 'day', fromMs } })).toMatch(/daily limit.*try again from about .*:00\. Keep the money free/);
  expect(waiting({ why: 'day' })).toMatch(/daily limit.*as soon as there is/);
  expect(waiting({ wait: { reason: 'spending' } })).toMatch(/full amount/);
  expect(waiting({})).toMatch(/full amount/);
  expect(waiting({ wait: { reason: 'bank' } })).toMatch(/hasn’t answered/);
  expect(waiting({ wait: { reason: 'checking' } })).toMatch(/Checking whether it can leave/);
  expect(billSays(bill({ wait: { reason: 'firstDay', fromMs } }), now)).toMatch(
    /New recipient or larger amount, so it can leave from about .*:00/,
  );
  expect(waiting({ wait: { reason: 'day', limit: '1000' } })).toContain('Your $1,000 a day for cards and transfers has no room');
  expect(waiting({ wait: { reason: 'day', limit: '5000' } })).toContain('Your $5,000 a day for bills has no room');
  // Only one that was sent waits for a receipt.
  expect(billGoes(bill({ wait: { reason: 'sent' } }), now)).toEqual({ is: 'sent' });
  expect(billSays(bill({ wait: { reason: 'sent' } }), now)).toContain('Waiting for the bank’s receipt');
  for (const stage of ['reserved', 'checking'] as const)
    for (const dueAt of [iso(now - HOUR), iso(now + HOUR)]) expect(billSays(bill({ stage, dueAt }), now)).not.toMatch(/receipt/);
});
it('warns against paying twice when the bank has yet to confirm a cancellation', () => {
  const pending = { stage: 'cancelling', wait: { reason: 'bank' } } as const;
  for (const frozen of [false, true]) {
    for (const one of [bill({ ...pending, releaseFrozen: true }), order(pending)]) {
      expect(billGoes(one, now, frozen)).toEqual({ is: 'going' });
      expect(billSays(one, now, frozen)).toBe('It may already be paid. The bank is checking. Don’t pay it a second time.');
    }
    expect(billGoes(bill({ stage: 'cancelling' }), now, frozen)).toEqual({ is: 'ending', held: frozen });
  }
});
it('takes a payment that has left for nothing that could still wait', () => {
  for (const stage of ['accepted', 'on_way'] as const) expect(billGoes(order({ stage, pause: '5' }), now, true)).toEqual({ is: 'sent' });
  for (const stage of ['arrived', 'stopped', 'returned', 'cancelled'] as const)
    expect(billGoes(order({ stage, pause: 'paused' }), now, true)).toEqual({ is: 'over' });
  expect(billGoes(order({ stage: 'submitting' }), now, true)).toEqual({ is: 'going' });
  expect(billSays(order({ stage: 'accepted' }), now)).toBeNull();
});
it('answers for exactly one freeze, and for the account it was saved for', () => {
  const missed = bill({ pause: '5', dueAt: iso(now - HOUR) });
  expect(missedBill(missed, 'p1')).toEqual({
    kind: 'bill',
    id: 'b',
    name: 'Rent',
    amount: '800',
    dueAt: missed.dueAt,
    pause: '5',
    account: 'p1',
  });
  expect(missedBill(bill({ pause: 'paused' }))).toBeNull();
  expect(sameMiss(missed, order({ pause: '5' }))).toBe(true);
  for (const other of [order({ pause: '6' }), order(), undefined]) expect(sameMiss(missed, other)).toBe(false);
});

it('explains when a later month can be set aside, separately from when it is due', () => {
  const at = now + HOUR;
  const wait = { reason: 'turn' as const, fromMs: String(at) };
  for (const row of [bill({ stage: 'waiting', wait }), { ...order(), stage: 'waiting' as const, wait }]) {
    expect(billSays(row, now)).toContain('from ' + billTime(at) + '. Until then the money stays free');
    expect(billSays(row, now, true)).toContain('frozen');
    expect(billSays(row, at)).toContain('Checking whether');
  }
});
