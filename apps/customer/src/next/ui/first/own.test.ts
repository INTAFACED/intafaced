/** Somebody who opens the page again sees the account they left, and never the older public read of it. */
import { expect, it } from 'vitest';
import type { Known } from '../../plug.ts';
import { isOwn } from './own.ts';

const COPIED = 1_000,
  OPENED = 5_000;
const known = (at: number): Known<unknown> => ({ is: 'known', value: 1, at }),
  old = (at: number): Known<unknown> => ({ is: 'old', value: 1, at }),
  loading: Known<unknown> = { is: 'loading' };

it('draws their own last figure while the newest is being read', () => {
  expect(isOwn(COPIED, OPENED, old(4_000), loading)).toBe(true);
});
it('takes no figure from before the copy for the copy’s own', () => {
  expect(isOwn(COPIED, OPENED, old(900), loading)).toBe(false);
});
it('waits for the trades where nothing was kept from the last visit', () => {
  expect(isOwn(COPIED, OPENED, loading, loading)).toBe(false);
  expect(isOwn(COPIED, OPENED, known(5_100), loading)).toBe(false);
  expect(isOwn(COPIED, OPENED, known(5_100), known(5_200))).toBe(true);
});
it('decides nothing about a copy made while the page was open: what was read before it is another account’s', () => {
  expect(isOwn(6_000, OPENED, known(5_100), known(5_200))).toBe(false);
  expect(isOwn(6_000, OPENED, old(5_100), loading)).toBe(false);
});
