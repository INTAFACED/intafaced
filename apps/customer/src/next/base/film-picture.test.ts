// @vitest-environment happy-dom
import { beforeEach, expect, test } from 'vitest';
import { createSettings } from '../live/you/settings';
import { onceSomebodyElse, pictureGone, SHOWS } from './film-picture';

type State = { session: { userId: string; subAccountId?: string } | null; restoring: boolean };
const page = (): { is(next: State): void; who: Parameters<typeof onceSomebodyElse>[0] } => {
  let state: State = { session: null, restoring: true };
  const tells = new Set<() => void>();
  return {
    is(next) {
      state = next;
      for (const tell of tells) tell();
    },
    who: { getState: () => state, subscribe: (tell) => (tells.add(tell), () => tells.delete(tell)) },
  };
};
const ALICE = { session: { userId: 'alice' }, restoring: false },
  NOBODY = { session: null, restoring: false };
beforeEach(() => localStorage.setItem(SHOWS, 'a picture'));
const stands = (): boolean => localStorage.getItem(SHOWS) !== null;

// Catches: the film lands in the desk of somebody who has just signed out, in this tab or another one.
test.each([
  ['signs out', ALICE, NOBODY],
  ['signs in', NOBODY, ALICE],
  ['gives the page to another person', ALICE, { session: { userId: 'bob' }, restoring: false }],
  ['goes to another account of theirs', ALICE, { session: { userId: 'alice', subAccountId: 'two' }, restoring: false }],
])('the picture is gone as soon as somebody %s', (_, before, after) => {
  const { is, who } = page();
  onceSomebodyElse(who, pictureGone);
  is(before);
  is({ ...before });
  // A page that finds out who is here, or asks again, is no change.
  expect(stands()).toBe(true);
  is({ session: null, restoring: true });
  expect(stands()).toBe(true);
  is(after);
  expect(stands()).toBe(false);
});

// Catches: amounts that somebody has just hidden stand in the film's last picture.
test('the picture is gone as soon as somebody hides their amounts', () => {
  createSettings().set({ hideAmounts: true });
  expect(stands()).toBe(false);
});
