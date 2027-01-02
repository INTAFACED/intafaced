import { overviews } from '@intafaced/savings-contract/examples';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavingsNow } from '../../../plug/rooms/savings.ts';
import { dollarSays, earned, firstMove, heldSays, inIt, moveNow, nextSays, reach, stateSays } from './words.ts';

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
  expect(firstMove(before, '100')).toBe('$401.45 goes into savings right after you confirm. $100 stays in your wallet.');
  expect(firstMove({ ...before, offers: { ...offers, from: '2026-12-31T08:06:00Z' } }, '100')).toMatch(
    /^\$401\.45 goes into savings at about \d\d:\d\d, because of your recent payment\. \$100 stays in your wallet\.$/,
  );
  expect(nextSays(next('08:14:00'), NOW)).toMatch(/^Next deposit: \$401\.45 at about \d\d:\d\d, unless you need it before\.$/);
  expect(nextSays(next('08:03:58'), NOW)).toBe('Next deposit: $401.45 within a minute.');
  expect(nextSays(next('08:02:00'), NOW)).toMatch(
    /^Deposit of \$401\.45 was due at \d\d:\d\d and hasn’t gone through\. The money is in your wallet\. We’ll keep trying\.$/,
  );
  expect(nextSays(next('08:05:00', true), NOW)).toMatch(
    /wasn’t accepted by the network\. The money is in your wallet\. Next try at about \d\d:\d\d\.$/,
  );
  expect(nextSays({ ...next('08:05:00'), walletOff: true }, NOW)).toBeNull();
});

// Catches: "$400 goes in at 16:10" for somebody whose account is frozen, or a freeze that nobody could look up shown as if there were one.
it('promises no move while the account is frozen, and says which of the two it is', () => {
  const plan = overviews.on.plan;
  expect(nextSays({ ...next('08:14:00'), held: 'frozen' }, NOW)).toBeNull();
  expect(nextSays({ ...next('08:14:00'), held: 'unanswered' }, NOW)).toBeNull();
  // With savings off there is no plan, and the form is all that they read.
  expect(firstMove({ ...overviews.off, free: '500', held: 'frozen' }, '100')).toMatch(
    /^Your account is frozen\. No deposits until you unfreeze it/,
  );
  expect(firstMove({ ...overviews.off, free: '500', held: 'unanswered' }, '100')).toMatch(/No deposits until it can\.$/);
  expect(heldSays({ ...overviews.on, plan, held: 'frozen' })).toMatch(
    /^Your account is frozen\. .*Turn savings off to withdraw everything/,
  );
  expect(heldSays({ ...overviews.on, plan, held: 'unanswered' })).toMatch(/^Account status can’t be checked right now/);
  expect(heldSays({ ...overviews.on, plan, held: null })).toBeNull();
});

// Catches: "$400 goes into savings right after you confirm" while the coin is off its dollar and nothing will go in.
it('promises no deposit while the coin is off its dollar, and says that the money can still leave', () => {
  const off = { ...overviews.off, free: '500', dollar: { price: '0.97', isOne: false } };
  expect(firstMove(off, '100')).toBe(
    'USDC trades at $0.97. No deposits until it is between $0.99 and $1.01. Withdrawals and payments go on.',
  );
  expect(dollarSays({ ...off, dollar: { price: null, isOne: false } })).toMatch(
    /price can’t be checked right now\. No deposits until it can\./,
  );
  expect(dollarSays({ ...off, dollar: { price: '1.0004', isOne: true } })).toBeNull();
  // An answer from before it said this.
  expect(dollarSays({ ...off, dollar: undefined })).toBeNull();
});

// Catches: "withdrawn automatically" right under "Nothing can be withdrawn right now", and an arrival that looks final while the network can still undo it.
it('never says two opposite things about what is inside, and says when an arrival isn’t final', () => {
  const stopping = (why: 'must_sign' | 'lent_out' | 'on_its_way'): SavingsNow => ({
    ...overviews.stopping,
    savings: { ...overviews.stopping.savings!, canLeaveNow: '0', why },
  });
  expect(reach(stopping('must_sign')).line).toMatch(
    /^Nothing can be withdrawn right now.*Turn savings on again, then off, to withdraw everything\.$/,
  );
  expect(stateSays(stopping('must_sign'))).not.toMatch(/withdrawn/);
  expect(stateSays(stopping('lent_out'))).toMatch(/withdrawn as soon as it’s available/);
  expect(stateSays(stopping('on_its_way'))).toMatch(/withdrawn automatically/);
  // Catches: "No more deposits" while the signature that ends their approval is still missing.
  for (const why of ['must_sign', 'lent_out', 'on_its_way'] as const)
    expect([true, false].map((canSignStop) => /No more deposits/.test(stateSays({ ...stopping(why), canSignStop })!))).toEqual([
      false,
      true,
    ]);
  const [done] = overviews.on.moves;
  expect(moveNow({ ...done!, state: 'arrived', final: false })).toMatch(/could still undo it/);
  expect(moveNow(done!)).not.toMatch(/undo/);
});

// Catches: "$330.42" here beside "$330.41 in savings" in Money, where a millionth is missing and nobody can take that cent out.
it('says what can really be taken out, and calls no millionth a loss', () => {
  expect(['896.659999', '896.66', '896.655', '0'].map(inIt)).toEqual(['$896.65', '$896.66', '$896.65', '$0.00']);
  expect(earned('-0.000001')).toBe('None yet');
});
