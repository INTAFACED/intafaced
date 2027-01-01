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

// Catches: the lowest amount offered to everybody, because the network was asked about blocks that aren't there yet and said no.
it('offers to keep as cash what they spent in two weeks, in whole tens', async () => {
  const [spends, quiet] = [await w.person({ dollars: 1_000 }), await w.person({ dollars: 1_000 })];
  expect(await w.pay(spends, '200')).toBe(true);
  expect(await w.pay(spends, '133.5')).toBe(true);
  expect((await w.see(spends)).offers.keep).toBe('340');
  expect((await w.see(quiet)).offers.keep).toBe('100');
});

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
  const said = call.payWithSavings({ need: usd(500), wallet: usd(200), keep: usd(200), can: units(canLeaveNow), worth: units(worth) })!;
  expect(await w.pay(ada, '500')).toBe(false);
  expect(await w.fill(ada, '500')).toMatchObject({ state: 'there', move: { way: 'out', because: 'payment', amount: '500' } });
  expect(await w.pay(ada, '500')).toBe(true);
  // What the review said before the yes is what is there after it. The month goes on earning meanwhile, by less than a cent.
  expect(await w.has(ada)).toBe(said.wallet);
  const paid = await w.settled(ada, (inside) => inside < usd(310));
  const more = units(paid.savings?.worth ?? '0') - said.earning;
  expect(more >= -1n && more < usd(0.01)).toBe(true);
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
