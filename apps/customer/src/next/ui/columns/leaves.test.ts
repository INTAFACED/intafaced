import { expect, test } from 'vitest';
import type { Place } from '../../plug/money.ts';
import { leavesOf } from './leaves.ts';

// Catches: "$11,106.03 can leave now" over a trading account that couldn't be read, and "Can leave now $0.00" where nobody had said it (the beta, 25 Dec 2026).
test('promises only what was just read: an old figure has its time, and what nobody said is no zero', () => {
  const at = new Date().setHours(0, 0, 0, 0);
  const place = (more: Partial<Place> = {}) =>
    ({ where: 'trading', read: 'known', at: Date.now(), stuck: [], mayLeave: '11106.03', ...more }) as Place;
  const silent = { id: 'trading', where: 'trading', amount: null } as const;
  expect(leavesOf(place(), [])).toEqual({ label: 'Can leave now', amount: '11106.03', now: true });
  // a little late, and it answers
  expect(leavesOf(place({ read: 'old' }), []).now).toBe(true);
  expect(leavesOf(place({ read: 'old' }), [silent])).toMatchObject({ amount: '11106.03', now: false });
  expect(leavesOf(place({ read: 'old', at }), [silent]).label).toMatch(/^Could leave (at|on) /);
  expect(leavesOf(place({ read: 'old', at }), [{ ...silent, id: 'wallet-Base', where: 'wallet' }]).amount).toBe('11106.03');
  expect(leavesOf(place({ read: 'unknown', mayLeave: '0' }), [silent])).toMatchObject({ amount: null, now: false });
  const check = {
    why: 'check',
    words: 'We couldn’t read what may leave',
    amount: '50',
    parts: null,
    free: null,
  } as unknown as Place['stuck'][number];
  expect(leavesOf(place({ mayLeave: '0', stuck: [check] }), [])).toMatchObject({ amount: null, now: false });
});
