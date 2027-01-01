import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { usd, World } from './support/world.js';

/** The app gives somebody another wallet than the one they first looked at their savings with. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());
/** The service asks for the wallet again only after a while. A new start has to ask at once. */
const startAnew = async () => {
  await w.pause();
  await w.start();
};

// Catches: savings that answer with a fault for good once the app gave somebody a second wallet, and a plan that starts at the wallet they had before.
it('follows them to the new wallet while they never switched savings on, and words for the old one count no more', async () => {
  const before = await w.person({ dollars: 1_000 });
  await w.look(before, 'the network to be seen', (seen) => seen.asOf !== null && seen.savings !== null);
  const old = await w.ok(before, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '200' } });
  const now = await w.otherWallet(before, 500);
  await startAnew();
  await w.see(now);
  expect(await w.no(now, call.SAVINGS_SIGN, { at: { id: old.id }, body: { signatures: await w.signed(before, old.toSign) } })).toBe(
    '409 savings.plan_over',
  );
  await w.switchOn(now, { keep: '200' });
  await w.settled(now);
  expect([await w.has(before), await w.has(now)]).toEqual([usd(1_000), usd(200)]);
});

// Catches: savings that are lost from sight, or a plan that moves another wallet's money, because the new wallet took the old one's place.
it('puts no other wallet in the place of one that savings were switched on with', async () => {
  const saver = await w.saver(1_000);
  await w.otherWallet(saver, 500);
  await startAnew();
  expect(await w.no(saver, call.SAVINGS_READ)).toMatch(/^500 /);
  expect(await w.has(saver)).toBe(usd(200));
});
