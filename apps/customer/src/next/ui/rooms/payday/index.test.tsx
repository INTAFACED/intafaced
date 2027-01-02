// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { paydayLine } from './index.tsx';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
const at = Date.parse('2027-01-01T00:00:00Z');
const rent: DueBill = { id: 'r', name: 'Rent', amount: '50', dueAt: new Date(at).toISOString(), stage: 'reserved', receipt: null };
const value: PaydayPlan = { weekly: true, moves: [], rule: null, bills: [rent] };
const current = { is: 'known' as const, at, value };
it('explains a reserve on the closed Money entry and never repeats a stale amount', () => {
  expect(paydayLine(current, at - 1)).toMatch(/Rent · \$50(\.00)? set aside/);
  expect(paydayLine({ ...current, is: 'old' }, at - 1)).not.toContain('Rent');
  expect(paydayLine({ ...current, value: { ...value, weekly: false } }, at - 1)).not.toContain('Rent');
});
it('names the bill that still waits for its money before one that is safe', () => {
  const studio = { ...rent, id: 's', name: 'Studio', stage: 'waiting' as const };
  expect(paydayLine({ ...current, value: { ...value, bills: [rent, studio] } }, at - 1)).toBe('Studio · not set aside yet');
});
it('leads with a missed bill before a later reserve and waits for a receipt', () => {
  const later = { ...rent, id: 'b', name: 'Phone', dueAt: new Date(at + 86400000).toISOString() };
  const line = (stage: DueBill['stage']) => paydayLine({ ...current, value: { ...value, bills: [{ ...rent, stage }, later] } }, at);
  expect(line('waiting')).toBe('Rent · past due');
  expect(line('checking')).toBe('Rent · being checked');
  expect(line('reserved')).toBe('Rent · due now');
  expect(line('cancelling')).toBe('Rent · checking release');
  expect(line('cancelled')).toContain('Phone');
  const held = { ...rent, leavesAt: '2027-01-01T10:00:00.000Z' };
  expect(paydayLine({ ...current, value: { ...value, bills: [held, later] } }, at)).toMatch(/^Rent · leaves from .*1 Jan.*, \d\d:00$/);
});

it('shows a missed payment and a pending legacy payday for its matching wallet', () => {
  const rule = { weekday: 'friday', earnings: 'legacy', cap: '25', earningOwner: 'Alice', nextRunAt: rent.dueAt };
  const moves = [{ source: 'rule', status: 'prepared', moveKey: 'week', owner: 'alice', amount: '25', venueNonce: null }];
  const open = { ...value, bills: [], moves, rule };
  expect(paydayLine({ ...current, value: open }, at)).toBe('Review payday');
  // It waits for a yes, and a bill that is set aside waits for nothing.
  expect(paydayLine({ ...current, value: { ...open, bills: [rent] } }, at - 1)).toBe('Review payday');
  expect(paydayLine({ ...current, value: { ...open, rule: { ...rule, earningOwner: 'Bob' } } }, at)).not.toBe('Review payday');
  expect(paydayLine({ ...current, value: { ...open, bills: [{ ...rent, pause: '1' }] } }, at)).toContain('review missed payment');
});
