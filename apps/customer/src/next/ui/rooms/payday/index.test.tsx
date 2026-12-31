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
it('leads with a missed bill before a later reserve and waits for a receipt', () => {
  const later = { ...rent, id: 'b', name: 'Phone', dueAt: new Date(at + 86400000).toISOString() };
  const line = (stage: DueBill['stage']) => paydayLine({ ...current, value: { ...value, bills: [{ ...rent, stage }, later] } }, at);
  expect(line('waiting')).toBe('Rent · past due');
  expect(line('checking')).toBe('Rent · awaiting receipt');
  expect(line('reserved')).toBe('Rent · awaiting receipt');
  expect(line('cancelling')).toBe('Rent · checking release');
  expect(line('cancelled')).toContain('Phone');
  const held = { ...rent, leavesAt: '2027-01-01T10:00:00.000Z' };
  expect(paydayLine({ ...current, value: { ...value, bills: [held, later] } }, at)).toBe('Rent · leaves at 10:00 UTC');
});
