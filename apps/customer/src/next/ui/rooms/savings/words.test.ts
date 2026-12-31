import { overviews } from '@intafaced/savings-contract/examples';
import { expect, it } from 'vitest';
import type { SavingsNow } from '../../../plug/rooms/savings.ts';
import { firstMove, nextSays } from './words.ts';

const NOW = Date.parse('2026-12-31T08:04:00Z');
const next = (from: string, again = false): SavingsNow => ({
  ...overviews.more,
  next: { amount: '401.450397', from: `2026-12-31T${from}Z`, again },
});

// Catches: "goes in now" for money that goes in ten minutes later, and a time that has long passed still written as one to come.
it('says when money goes in, and what became of it when that time has passed', () => {
  const offers = { ...overviews.off.offers, from: null },
    before = { ...overviews.off, free: '501.450397', offers };
  expect(firstMove(before, '100')).toBe('$401.45 goes in right after your yes, and $100 stays in your wallet.');
  expect(firstMove({ ...before, offers: { ...offers, from: '2026-12-31T08:06:00Z' } }, '100')).toMatch(
    /^\$401\.45 goes in at about \d\d:\d\d, because you have just paid from it, and \$100 stays in your wallet\.$/,
  );
  expect(nextSays(next('08:14:00'), NOW)).toMatch(/^\$401\.45 more goes in at about \d\d:\d\d, unless you need it before\.$/);
  expect(nextSays(next('08:03:58'), NOW)).toBe('$401.45 more goes in within the next minute.');
  expect(nextSays(next('08:02:00'), NOW)).toMatch(
    /^\$401\.45 should have gone in at \d\d:\d\d and hasn’t yet\. It’s in your wallet, and we keep trying\.$/,
  );
  expect(nextSays(next('08:05:00', true), NOW)).toMatch(
    /the network didn’t take it\. It’s in your wallet, and we try again at about \d\d:\d\d\.$/,
  );
  expect(nextSays({ ...next('08:05:00'), walletOff: true }, NOW)).toBeNull();
});
