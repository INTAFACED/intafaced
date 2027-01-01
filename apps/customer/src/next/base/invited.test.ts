// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { forgetInvited, invitedTo, keepInvited } from './invited';

const CODE = 'F3VgSKeCTZf1anc5';
beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

// Catches: an invitation that is gone once the code came in another tab, or after a night, and one that the next person on this computer finds.
it('waits through the sign-up and a day, for the one who signs in first and for nobody after them', () => {
  vi.useFakeTimers({ now: 1_000_000 });
  keepInvited(null, CODE);
  vi.advanceTimersByTime(86_400_000);
  expect(invitedTo('ana')).toBe(CODE);
  expect(invitedTo(null)).toBeNull();
  expect(invitedTo('ben')).toBeNull();
  expect(invitedTo('ana')).toBe(CODE);
  forgetInvited('ana');
  expect(invitedTo('ana')).toBeNull();
});
it('ends after a month, and keeps nothing that isn’t a code', () => {
  vi.useFakeTimers({ now: 1_000_000 });
  keepInvited('ana', CODE);
  vi.advanceTimersByTime(31 * 86_400_000);
  expect(invitedTo('ana')).toBeNull();
  keepInvited('ana', '../desk');
  expect(localStorage.length).toBe(0);
  localStorage.setItem('intafaced.next.ana.invited-group', '{"code":');
  expect(invitedTo('ana')).toBeNull();
});
