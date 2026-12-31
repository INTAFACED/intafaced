import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { units, usd, World } from './support/world.js';

/** What was brought out to pay with waits for that payment. The times are those a person meets, not the short ones of the other stories. */
const SETTLE = 600;
let w: World;
beforeAll(async () => {
  w = await World.create({ SAVINGS_SETTLE_SECONDS: String(SETTLE) });
  await w.start();
});
afterAll(() => w?.stop());

/** Many rounds of the service, each of which could move something. */
const rounds = () => new Promise((done) => setTimeout(done, 4_000));

// Catches: "it's there, pay now", and then it goes back into savings before they could.
it('money brought out for a payment stays there, also right after they changed their level', async () => {
  const ada = await w.saver(1_000);
  // The same level again: under this new plan nothing has gone in yet.
  await w.switchOn(ada, { keep: '200' });
  expect(await w.fill(ada, '700')).toMatchObject({ state: 'there' });
  await rounds();
  expect(await w.runs(ada, 'in')).toBe(1);
  expect(await w.pay(ada, '700')).toBe(true);
});

// Catches: "you have enough", and then the round that was waiting takes it into savings.
it('money that was enough without savings stays there too, and the page says from when it will go in', async () => {
  const ben = await w.saver(1_000);
  await w.chain.mint(ben.wallet.address, usd(400));
  await w.look(ben, 'the new money to be seen', (seen) => seen.next !== null);
  const asked = Date.now();
  expect(await w.fill(ben, '600')).toMatchObject({ state: 'enough', move: null });
  const { next } = await w.look(ben, 'the wait to begin anew', (seen) => Date.parse(seen.next?.from ?? '') >= asked + SETTLE * 1_000);
  expect(units(next?.amount ?? '0')).toBe(usd(400));
  await rounds();
  expect(await w.runs(ben, 'in')).toBe(1);
  expect(await w.pay(ben, '600')).toBe(true);
  expect((await w.ok(ben, call.SAVINGS_OFF)).overview.state).toBe('stopping');
});
