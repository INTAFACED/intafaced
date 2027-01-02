import { expect, it } from 'vitest';
import type { Row } from '@/lib/ops-desk/types';
import { alarmNow } from './shop-alarm-page';

const cell = (key: string, value: string | null) => ({ key, label: key, kind: 'text' as const, detail: false, value });
const row = (id: string, payment: string | null, says: string, endedAt: string | null): Row => ({
  id,
  cells: [cell('payment', payment), cell('says', says), cell('endedAt', endedAt)],
});

// Catches: a notification that opens a settled alarm while the same payment rings again, and one that opens somebody else's.
it('opens the alarm that was asked for, or the one that rings now for the same payment', () => {
  const rows = [
    row('9', 'p1', 'twice', null),
    row('8', 'p1', 'difference', null),
    row('7', 'p2', 'twice', null),
    row('4', 'p1', 'twice', 'then'),
  ];
  expect(alarmNow(rows, '4')?.id).toBe('9');
  expect(alarmNow(rows, '7')?.id).toBe('7');
  expect(alarmNow([row('3', null, 'silence', null), row('2', null, 'silence', 'then')], '2')?.id).toBe('2');
  expect(alarmNow(rows, '1')).toBeUndefined();
});
