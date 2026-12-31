import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { units, usd, World } from './support/world.js';

/** What a person does with it, with every dollar counted on the network itself. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

// Catches: a cent that is lost, made up or counted twice anywhere between the wallet, the pool and what the page says.
it('switched on, earned a month, paid from it, switched off: the cents add up', async () => {
  const ada = await w.person({ dollars: 1_000 });
  expect(await w.see(ada)).toMatchObject({ state: 'off', practice: true, plan: null });
  await w.switchOn(ada, { keep: '200' });
  const put = await w.settled(ada);
  expect(await w.has(ada)).toBe(usd(200));
  expect(put).toMatchObject({ state: 'on', free: '200', plan: { keep: '200' }, savings: { putIn: '800', takenOut: '0', why: null } });
  expect(put.rate).toMatchObject({ paidBy: 'practice' });
  expect(Number(put.rate?.percent)).toBeGreaterThan(3);
  expect(put.moves).toMatchObject([{ way: 'in', because: 'level', amount: '800' }]);

  await w.practice(ada, 'month');
  const later = await w.look(ada, 'a month of interest', (seen) => units(seen.savings?.earned ?? '0') > usd(2));
  const { worth, earned, canLeaveNow } = later.savings ?? { worth: '0', earned: null, canLeaveNow: '0' };
  // 5% a year on two thirds of it, for a month: about $2.18.
  expect(units(earned ?? '0')).toBeLessThan(usd(2.5));
  expect(units(worth)).toBe(usd(800) + units(earned ?? '0'));
  expect(canLeaveNow).toBe(worth);

  // More than the cash: what is missing comes out, and what stays as cash with it.
  expect(await w.pay(ada, '500')).toBe(false);
  expect(await w.fill(ada, '500')).toMatchObject({ state: 'there', move: { way: 'out', because: 'payment', amount: '500' } });
  expect(await w.pay(ada, '500')).toBe(true);
  expect(await w.has(ada)).toBe(usd(200));
  const paid = await w.settled(ada, (inside) => inside < usd(310));
  expect(units(paid.savings?.worth ?? '0') + units(paid.savings?.takenOut ?? '0') - usd(800)).toBe(units(paid.savings?.earned ?? '0'));

  const { toSign, overview } = await w.ok(ada, call.SAVINGS_OFF);
  expect(overview.state).toBe('stopping');
  await w.ok(ada, call.SAVINGS_OFF_SIGN, { body: { signature: (await w.signed(ada, toSign))[0]?.signature } });
  const over = await w.look(ada, 'it to be off', (seen) => seen.state === 'off' && !seen.canSignStop);
  expect(over).toMatchObject({ plan: null, savings: { worth: '0', canLeaveNow: '0', why: null } });
  // All that there ever was: what she began with, what it earned, less what she paid.
  expect(await w.has(ada)).toBe(usd(500) + units(over.savings?.earned ?? '0'));
  expect(units(over.savings?.earned ?? '0')).toBeGreaterThan(usd(2));
  await w.chain.finish();
  const final = await w.look(ada, 'everything to be final', (seen) => seen.moves.every((move) => move.final));
  expect(final.moves.map((move) => [move.way, move.because, move.state])).toEqual([
    ['out', 'off', 'done'],
    ['out', 'payment', 'done'],
    ['in', 'level', 'done'],
  ]);
  expect(final.moves.every((move) => Number(move.fee?.amount) > 0)).toBe(true);
});

// Catches: a number that promises more than the pool can pay, and a "no" that doesn't say why.
it('when the pool runs short the number goes down at once and says why, and comes back with the cash', async () => {
  const ben = await w.person({ dollars: 500 });
  await w.switchOn(ben, { keep: '100' });
  await w.settled(ben);
  await w.practice(ben, 'dry');
  const dry = await w.look(ben, 'the pool to be dry', (seen) => seen.savings?.canLeaveNow === '0');
  expect(dry).toMatchObject({ practiceDay: 'dry', savings: { why: 'lent_out' } });
  expect(units(dry.savings?.worth ?? '0')).toBeGreaterThanOrEqual(usd(400) - 1n);
  const before = await w.has(ben);
  expect(await w.no(ben, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '150' } })).toBe('409 savings.pool_short');
  expect(await w.no(ben, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '5000' } })).toBe('409 savings.not_enough');
  // What the cash covers goes on as ever.
  expect(await w.fill(ben, '100')).toMatchObject({ state: 'enough', move: null });
  expect(await w.has(ben)).toBe(before);
  // Switched off on such a day it stays theirs, and comes by itself once the pool has it again.
  await w.ok(ben, call.SAVINGS_OFF);
  expect(await w.see(ben)).toMatchObject({ state: 'stopping', savings: { canLeaveNow: '0', why: 'lent_out' } });
  await w.practice(ben, 'calm');
  await w.look(ben, 'it to come back', (seen) => seen.state === 'off');
  expect(await w.has(ben)).toBeGreaterThanOrEqual(usd(500) - 1n);
});

// Catches: a loss that is hidden or called something else, and an account that stops adding up after one.
it('a lost loan is shown as less, below zero and with its day, and the sums still agree', async () => {
  const cid = await w.person({ dollars: 1_100 });
  await w.switchOn(cid, { keep: '100' });
  await w.settled(cid);
  await w.practice(cid, 'loss');
  const seen = await w.look(cid, 'the loss', (now) => (now.savings?.earned ?? '').startsWith('-') && now.savings?.lostAt !== null);
  const { worth, earned } = seen.savings ?? { worth: '0', earned: '0' };
  // A twentieth of two thirds.
  expect(units(earned ?? '0')).toBeLessThan(-usd(30));
  expect(units(earned ?? '0')).toBeGreaterThan(-usd(36));
  expect(units(worth)).toBe(usd(1_000) + units(earned ?? '0'));
  await w.ok(cid, call.SAVINGS_OFF);
  const over = await w.look(cid, 'it to be off', (now) => now.state === 'off');
  expect(await w.has(cid)).toBe(usd(1_100) + units(over.savings?.earned ?? '0'));
});
