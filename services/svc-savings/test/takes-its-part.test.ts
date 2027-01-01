import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { units, usd, World, type Human, type Order } from './support/world.js';

/** A payment that takes its part out of savings itself: that part is kept for it, and for nothing else, until it is paid or can't be any more. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

const keep = ({ nonce, diesAt }: Order) => ({ pays: nonce, diesAt: new Date(Number(diesAt) * 1_000).toISOString() });
const can = async (who: Human) => units((await w.see(who)).savings?.canLeaveNow ?? '0');

// Catches: two payments that are both told that the same savings are theirs, and a dollar that stays kept after it was paid.
it('keeps the part for one payment, says what it costs, and lets it go once that is paid', async () => {
  const ada = await w.saver(1_000);
  await w.putsNothingAway(ada);
  const before = await can(ada);
  const said = await w.ok(ada, call.SAVINGS_BESIDE, { body: { amount: '300' } });
  expect(said.pool).toBe((await w.own(ada)).pool);
  expect(BigInt(said.mostShares)).toBeGreaterThan(0n);
  // Only asked: nothing is kept.
  expect(await can(ada)).toBeGreaterThanOrEqual(before);

  const order = { ...(await w.order()), diesAt: (await w.chain.read.getBlock()).timestamp + 600n };
  const body = { amount: '300', keep: keep(order) };
  await w.ok(ada, call.SAVINGS_BESIDE, { body });
  // An answer that got lost is asked for again.
  await w.ok(ada, call.SAVINGS_BESIDE, { body });
  const kept = await can(ada);
  expect(kept).toBeLessThan(usd(501));
  expect(kept).toBeGreaterThanOrEqual(before - usd(300));
  expect(await w.no(ada, call.SAVINGS_BESIDE, { body: { amount: '1' } })).toBe('409 savings.busy');
  expect(await w.no(ada, call.SAVINGS_BESIDE, { body: { amount: '1', keep: keep(await w.order()) } })).toBe('409 savings.busy');
  // 200 in the wallet and 500 that can come: another payment gets those and not a dollar of the 300.
  expect(await w.no(ada, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '900' } })).toBe('503 savings.unseen');
  expect((await w.fill(ada, '700')).state).toBe('there');
  // With the 500 gone only the 300 are left, and they are kept.
  expect(await can(ada)).toBeLessThan(usd(1));

  expect(await w.pay(ada, '300', order)).toBe(true);
  await w.look(ada, 'the part to be free again', (seen) => units(seen.savings?.canLeaveNow ?? '0') >= usd(300));
});

// Catches: savings that are switched off in the same minute and take the part from under a payment somebody said yes to.
it('switched off meanwhile, everything else waits until the payment is over, and then all of it comes home', async () => {
  const ben = await w.saver(1_000);
  const order = { ...(await w.order()), diesAt: (await w.chain.read.getBlock()).timestamp + 600n };
  await w.ok(ben, call.SAVINGS_BESIDE, { body: { amount: '300', keep: keep(order) } });
  await w.ok(ben, call.SAVINGS_OFF);
  await w.levels(ben);
  expect(await w.has(ben)).toBe(usd(200));
  expect((await w.see(ben)).state).toBe('stopping');
  // Only the part of a payment that is named is free at once, and of no other.
  const body = { amount: '1', over: (await w.order()).nonce };
  expect(await w.no(ben, call.SAVINGS_BESIDE, { body })).toBe('409 savings.busy');
  await w.chain.wait(601n);
  await w.look(ben, 'it to be off', (seen) => seen.state === 'off');
  expect(await w.has(ben)).toBeGreaterThanOrEqual(usd(1_000));
  expect(await w.no(ben, call.SAVINGS_BESIDE, { body: { amount: '1' } })).toBe('409 savings.not_enough');
});

// Catches: somebody who keeps their savings for a day for a payment that never comes, and more than there is.
it('refuses more than there is, and to keep it for longer than an hour', async () => {
  const cid = await w.saver(300);
  expect(await w.no(cid, call.SAVINGS_BESIDE, { body: { amount: '200' } })).toBe('409 savings.not_enough');
  const order = await w.order();
  await w.ok(cid, call.SAVINGS_BESIDE, { body: { amount: '90', keep: keep({ ...order, diesAt: order.diesAt - 600n }) } });
  await w.ok(cid, call.SAVINGS_BESIDE, { body: { amount: '90', over: order.nonce } });
  const late = { ...(await w.order()), diesAt: (await w.chain.read.getBlock()).timestamp + 9_000n };
  expect(await w.no(cid, call.SAVINGS_BESIDE, { body: { amount: '50', keep: keep(late) } })).toBe('400 savings.input_invalid');
  expect(await w.no(null, call.SAVINGS_BESIDE, { body: { amount: '50' } })).toBe('401 savings.sign_in');
});
