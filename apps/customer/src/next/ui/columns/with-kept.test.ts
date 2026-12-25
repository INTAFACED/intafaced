/** What was known stays in the list while a part of it is still being read. TEST figures. */
import { expect, test } from 'vitest';
import type { Activity, Line } from '../../plug/money.ts';
import { withKept } from './with-kept.ts';

const rest = { market: null, amount: '1', more: null, asset: 'USDC', effect: '0', fee: null, where: null };
const line = (id: string, at: number): Line => ({ ...rest, id, at, what: 'transfer', words: id, state: 'done' });
const now = (lines: Line[], more: Partial<Activity> = {}): Activity => ({ lines, sums: null, gaps: [], more: false, ...more });
const ids = (a: Activity | null) => a?.lines.map((l) => l.id);
const kept = { lines: [line('close', 30), line('withdrawal', 20), line('deposit', 10)], gaps: [], more: false };

// Catches: a withdrawal that left the page after a reload, because its list was the slow one (seen on a preview of the beta, 25 Dec 2026).
test('a known line stays while its list is still being read, in its place, and once', () => {
  const half = now([line('newer', 40), line('close', 30), line('deposit', 10)], { coming: ['What left your account'] });
  expect(ids(withKept(half, kept))).toEqual(['newer', 'close', 'withdrawal', 'deposit']);
});
test('once everything answered, only that is told', () => {
  expect(ids(withKept(now([line('close', 30)]), kept))).toEqual(['close']);
});
test('what is older than the page that is here waits for the next one', () => {
  expect(ids(withKept(now([line('close', 30)], { more: true, coming: ['x'] }), kept))).toEqual(['close']);
});
test('before the first answer the last reading stands, without a sum', () => {
  expect(withKept(null, kept)).toEqual({ ...kept, sums: null });
  expect(withKept(null, null)).toBeNull();
});
