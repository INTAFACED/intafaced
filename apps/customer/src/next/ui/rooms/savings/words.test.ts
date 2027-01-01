import { overviews } from '@intafaced/savings-contract/examples';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavingsNow } from '../../../plug/rooms/savings.ts';
import { earned, firstMove, heldSays, inIt, moveNow, nextSays, reach, stateSays } from './words.ts';

const NOW = Date.parse('2026-12-31T08:04:00Z');
// What goes in on another day says the day, not the hour.
beforeEach(() => void vi.setSystemTime(NOW));
afterEach(() => void vi.useRealTimers());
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

// Catches: "$400 goes in at 16:10" for somebody whose account is frozen, or a freeze that nobody could look up shown as if there were one.
it('promises no move while the account is frozen, and says which of the two it is', () => {
  const plan = overviews.on.plan;
  expect(nextSays({ ...next('08:14:00'), held: 'frozen' }, NOW)).toBeNull();
  expect(nextSays({ ...next('08:14:00'), held: 'unanswered' }, NOW)).toBeNull();
  // With savings off there is no plan, and the form is all that they read.
  expect(firstMove({ ...overviews.off, free: '500', held: 'frozen' }, '100')).toMatch(/^Your account is frozen, so nothing can go in\./);
  expect(firstMove({ ...overviews.off, free: '500', held: 'unanswered' }, '100')).toMatch(/Until we can, nothing goes in\.$/);
  expect(heldSays({ ...overviews.on, plan, held: 'frozen' })).toMatch(
    /^Your account is frozen, .*Switch savings off, and it all comes back/,
  );
  expect(heldSays({ ...overviews.on, plan, held: 'unanswered' })).toMatch(/^We can’t check right now/);
  expect(heldSays({ ...overviews.on, plan, held: null })).toBeNull();
});

// Catches: "it comes back by itself" right under "None of it can come back right now", and an arrival that looks final while the network can still undo it.
it('never says two opposite things about what is inside, and says when an arrival isn’t final', () => {
  const stopping = (why: 'must_sign' | 'lent_out' | 'on_its_way'): SavingsNow => ({
    ...overviews.stopping,
    savings: { ...overviews.stopping.savings!, canLeaveNow: '0', why },
  });
  expect(reach(stopping('must_sign')).line).toMatch(
    /^None of it can come back.*Switch it on once more, and then off: all of it comes back\.$/,
  );
  expect(stateSays(stopping('must_sign'))).not.toMatch(/comes back/);
  expect(stateSays(stopping('lent_out'))).toMatch(/comes back as soon as it is free/);
  expect(stateSays(stopping('on_its_way'))).toMatch(/comes back by itself/);
  const [done] = overviews.on.moves;
  expect(moveNow({ ...done!, state: 'arrived', final: false })).toMatch(/could still undo it/);
  expect(moveNow(done!)).not.toMatch(/undo/);
});

// Catches: "$896.65" beside "Into savings $896.66", because the pool kept a millionth of a dollar, and a cent that isn't there.
it('counts all that went in while the pool has kept no more than a millionth of it', () => {
  expect(['896.659999', '896.66', '896.655', '0'].map(inIt)).toEqual(['$896.66', '$896.66', '$896.65', '$0.00']);
  expect(earned('-0.000001')).toBe('Nothing yet');
});
