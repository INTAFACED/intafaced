import type { PublicAccount } from '@intafaced/account-reader';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { expect, test } from 'vitest';
import { leaves, leaving, mayLeave, withStop, type Leaves, type Sight } from './index.js';
import { sightOf, wayOf, type Made } from './testing/replay.testkit.js';

/** $5,000 in trading, long 0.5 BTC from 50,000 at 10×, and a stop at 48,000. */
const at = (mark: number, stop = 48_000, shares = false): Made => ({
  cash: 5_000,
  shares,
  at: 0,
  slip: 0,
  trades: [{ coin: 'BTC', way: 1, size: 0.5, entry: 50_000, mark, stop, leverage: 10 }],
});
const ask = (made: Made, more: Partial<PublicAccount> = {}): Leaves => {
  const sight = sightOf(made);
  return leaves({ ...sight, account: { ...sight.account, ...more } }, wayOf(made));
};
const usd = (x: bigint | null): number | null => (x === null ? null : Number(formatAmount(x)));

test.each([false, true])('a price that rises with the same stop frees nothing more (one balance: %s)', (shares) => {
  const [low, high] = [ask(at(49_000, 48_000, shares)), ask(at(56_000, 48_000, shares))];
  expect(usd(low.amount)).toBeGreaterThan(1_100);
  expect(usd(low.amount)).toBeLessThan(1_300);
  expect(Math.abs(usd(high.amount)! / usd(low.amount)! - 1)).toBeLessThan(0.02);
  expect(high.held).toBe('trades');
});

test('it names the stop that lets more leave, and with that stop just so much may', () => {
  const made = at(56_000);
  const { arrives, next } = ask(made);
  expect(next).toMatchObject({ market: 'BTC', first: false, price: parseAmount('52000') });
  const sight = sightOf(made);
  const then: Sight = { ...sight, account: withStop(sight.account, 'BTC', next!.price) };
  expect(mayLeave(sight, wayOf(made), next!.amount)).toBe(false);
  expect(mayLeave(then, wayOf(made), next!.amount)).toBe(true);
  expect(next!.amount - parseAmount('1') - arrives!).toBe(next!.more);
  expect(usd(next!.more)).toBeGreaterThan(1_000);
});

test('a trade without a stop lets nothing leave, and the stop that would is named', () => {
  const answer = ask(at(49_000), { orders: [] });
  expect(answer).toMatchObject({ amount: 0n, arrives: 0n, held: 'missing', reason: { what: 'no stop' }, next: { first: true } });
  expect(usd(answer.next!.amount)).toBeGreaterThan(50);
});

test('what can’t be read is no zero', () => {
  const made = at(49_000);
  expect(leaves(sightOf(made), { ...wayOf(made), free: null })).toMatchObject({ amount: null, arrives: null, held: 'unread' });
  const { terms } = sightOf(made).account;
  expect(ask(made, { terms: { ...terms, loans: null } })).toMatchObject({ amount: null, held: 'unread' });
  expect(ask(made, { terms: { ...terms, marginMode: 'portfolio' } })).toMatchObject({ amount: null, held: 'unread' });
});

test('with nothing open, all that the exchange lets go may leave, as long as it is worth a withdrawal', () => {
  const made: Made = { ...at(49_000), trades: [] };
  expect(ask(made)).toMatchObject({ amount: parseAmount('5000'), arrives: parseAmount('4999'), held: 'free', next: null });
  const sight = sightOf(made);
  expect(leaves(sight, { ...wayOf(made), least: parseAmount('6000') })).toMatchObject({ amount: 0n, held: 'small' });
  expect(leaves(sight, { ...wayOf(made), most: parseAmount('100') })).toMatchObject({ amount: parseAmount('100'), held: 'free' });
  expect(leaves(sight, { ...wayOf(made), free: parseAmount('1') })).toMatchObject({ amount: 0n, arrives: 0n, held: 'small' });
});

test('up to the most every stop is reached, and past it the one that comes too late is named', () => {
  const made = at(56_000);
  const sight = sightOf(made);
  const { amount } = leaves(sight, wayOf(made));
  expect(leaving(sight, amount!)).toEqual({ is: 'holds', open: true });
  expect(leaving(sight, amount! + parseAmount('100'))).toEqual({
    is: 'breaks',
    over: parseAmount('100'),
    late: { market: 'BTC', stop: parseAmount('48000') },
  });
  expect(leaving({ ...sight, account: { ...sight.account, orders: [] } }, parseAmount('1'))).toEqual({ is: 'missing' });
  expect(leaving(sightOf({ ...made, trades: [] }), parseAmount('1'))).toEqual({ is: 'holds', open: false });
  const { account } = sight;
  expect(leaving({ ...sight, account: { ...account, terms: { ...account.terms, loans: null } } }, 1n)).toEqual({ is: 'unread' });
});
