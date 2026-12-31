import { randomUUID } from 'node:crypto';
import { until } from '@intafaced/feature-test-kit';
import * as call from '@intafaced/savings-contract';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { units, usd, World } from './support/world.js';

/** Somebody froze their account: nothing of theirs moves by itself, and what they ask for themselves still brings their money back to them. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());
afterEach(() => {
  w.identity.frozen.clear();
  w.identity.silent = false;
  w.identity.asked = () => undefined;
});

// Catches: money that goes on moving for somebody who was told that everything stands still.
it('puts nothing in while it is frozen, says so, and after the thaw all of it goes in once', async () => {
  const ada = await w.saver(1_000);
  w.identity.frozen.add(ada.id);
  await w.chain.mint(ada.wallet.address, usd(400));
  await w.look(ada, 'the new money to be seen', (seen) => seen.free === '600');
  // Longer than any wait here, again and again.
  for (let i = 0; i < 4; i++) {
    await w.waited(ada, 3_600);
    await w.rounds(ada);
  }
  expect(await w.has(ada)).toBe(usd(600));
  expect(await w.see(ada)).toMatchObject({ held: 'frozen', next: null, state: 'on' });

  w.identity.frozen.clear();
  await w.look(ada, 'it to go in', (seen) => seen.savings !== null && units(seen.savings.worth) >= usd(1_199));
  await w.settled(ada);
  expect(await w.has(ada)).toBe(usd(200));
  expect(await w.runs(ada, 'in')).toBe(2);
  expect((await w.see(ada)).held).toBeNull();
});

// Catches: an answer from when it was decided, kept until it goes out. Whoever freezes in between is too late for nothing.
it('asks a last time right before it goes out', async () => {
  const ben = await w.saver(1_000);
  let questions = 0;
  // The first question is asked when it is decided. The page asks too, and nobody looks at it here.
  w.identity.asked = (who) => {
    if (who === ben.id && ++questions === 2) w.identity.frozen.add(ben.id);
  };
  await w.chain.mint(ben.wallet.address, usd(400));
  await expect.poll(() => w.moves(ben), { timeout: 45_000 }).toContainEqual({ way: 'in', over: 'frozen', sent_tx: null });
  await w.rounds(ben);
  expect(await w.has(ben)).toBe(usd(600));
  expect(await w.runs(ben, 'in')).toBe(1);
  // What had been promised for it is free again once no block can bring it any more, for whatever they pay themselves.
  await w.chain.wait(200n);
  await w.chain.finish();
  await until('what was promised to be free again', () => w.free(ben), { good: (free) => free >= usd(600) });
  expect(await w.promise(ben, '600')).not.toBeNull();
});

// Catches: savings that fill the wallet again and again for whoever is emptying it.
it('brings nothing back by itself because the wallet ran low, and all of it when they switch it off', async () => {
  const cid = await w.saver(1_000);
  w.identity.frozen.add(cid.id);
  await w.empties(cid);
  for (let i = 0; i < 4; i++) {
    await w.waited(cid, 3_600);
    await w.rounds(cid);
  }
  expect(await w.has(cid)).toBe(0n);
  expect(await w.runs(cid, 'out')).toBe(0);
  await w.switchOff(cid);
  expect(await w.has(cid)).toBeGreaterThanOrEqual(usd(799));
});

it('brings back what they need for a payment of their own', async () => {
  const dan = await w.saver(1_000);
  w.identity.frozen.add(dan.id);
  expect(await w.fill(dan, '500')).toMatchObject({ state: 'there' });
  expect(await w.has(dan)).toBe(usd(700));
});

// Catches: silence taken for a no.
it('nobody can say whether it is frozen: nothing moves by itself until somebody can', async () => {
  const eve = await w.saver(1_000);
  w.identity.silent = true;
  await w.chain.mint(eve.wallet.address, usd(400));
  await w.look(eve, 'the new money to be seen', (seen) => seen.free === '600');
  await w.waited(eve, 3_600);
  await w.rounds(eve);
  expect(await w.has(eve)).toBe(usd(600));
  expect(await w.see(eve)).toMatchObject({ held: 'unanswered', next: null });
  w.identity.silent = false;
  await w.look(eve, 'it to go in', (seen) => seen.savings !== null && units(seen.savings.worth) >= usd(1_199));
});

// Catches: a yes that counts while everything is frozen, and an account nobody froze that is held with it.
it('isn’t switched on while it is frozen, and others go on', async () => {
  const [fay, gus] = [await w.person({ dollars: 1_000 }), await w.person({ dollars: 1_000 })];
  w.identity.frozen.add(fay.id);
  await w.look(fay, 'the network to be seen', (seen) => seen.asOf !== null && seen.savings !== null);
  const { id, toSign } = await w.ok(fay, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '200' } });
  const signatures = await w.signed(fay, toSign);
  expect(await w.no(fay, call.SAVINGS_SIGN, { at: { id }, body: { signatures } })).toBe('403 savings.frozen');
  expect((await w.see(fay)).state).toBe('off');
  await w.switchOn(gus, { keep: '200' });
  await w.settled(gus);
  expect(await w.has(gus)).toBe(usd(200));
});
