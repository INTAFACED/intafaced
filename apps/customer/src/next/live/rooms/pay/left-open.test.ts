// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sweep } from '../../left-behind.ts';
import { leftOpen } from './left-open.ts';

let who: string | null = 'ada';
const heard = new Set<() => void>(),
  userId = { read: () => who, watch: (tell: () => void) => (heard.add(tell), () => void heard.delete(tell)) },
  turn = (next: string | null): void => {
    who = next;
    sweep(next);
    for (const tell of heard) tell();
  };
beforeEach(() => {
  vi.useFakeTimers({ now: 1_798_776_000_000 });
  localStorage.clear();
  who = 'ada';
});
afterEach(() => vi.useRealTimers());

// Catches: a payment forgotten by a page that loads again, or one that comes back after its end was read.
it('keeps the pressed payment through a reload until its end was read', () => {
  leftOpen(userId).pressed('one');
  const after = leftOpen(userId);
  expect(after.read()).toEqual({ where: 'one', at: Date.now() });
  after.told('another');
  expect(after.read()?.where).toBe('one');
  after.told('one');
  expect(after.read()).toBeNull();
  expect(leftOpen(userId).read()).toBeNull();
});

// Catches: a payment of one person shown to the next one in this browser, and an old one in the way of a new visit.
it('shows it to nobody else, not after a sign-out, and not a day later', () => {
  const page = leftOpen(userId);
  page.pressed('hers');
  turn('bo');
  expect(page.read()).toBeNull();
  expect(JSON.stringify({ ...localStorage })).not.toContain('hers');
  turn('ada');
  expect(page.read()).toBeNull();
  page.pressed('again');
  turn(null);
  expect(page.read()).toBeNull();
  turn('ada');
  page.pressed('old');
  vi.advanceTimersByTime(24 * 60 * 60_000);
  expect(page.read()).toBeNull();
});
