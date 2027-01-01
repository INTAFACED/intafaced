import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Human } from './support/world.js';
import { usd, World } from './support/world.js';

/** Somebody whose wallet opens only with its passkey takes a second one, and the app goes on with that. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

/** The app gives them another wallet, with this much in it. A service that has just started asks at once which one it is. */
async function takesAnother(who: Human, dollars: number): Promise<Human> {
  const next = { ...who, wallet: privateKeyToAccount(generatePrivateKey()) };
  w.humans.set(who.id, { ...next, hasWallet: true });
  await w.chain.mint(next.wallet.address, usd(dollars));
  await w.pause();
  await w.start();
  return next;
}

// Catches: savings that answer nothing any more once somebody who only looked at them has a second wallet.
it('savings that were never switched on go with the wallet, and what wasn’t signed for the one before it counts no more', async () => {
  const before = await w.person({ dollars: 500 });
  await w.look(before, 'the network to be seen', (seen) => seen.asOf !== null);
  const old = await w.ok(before, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '100' } });

  const ada = await takesAnother(before, 900);
  expect((await w.see(ada)).state).toBe('off');
  const late = { at: { id: old.id }, body: { signatures: await w.signed(before, old.toSign) } };
  expect(await w.no(ada, call.SAVINGS_SIGN, late)).toBe('404 savings.not_found');

  await w.switchOn(ada, { keep: '200' });
  await w.settled(ada);
  expect(await w.has(ada)).toBe(usd(200));
  expect(await w.has(before)).toBe(usd(500));
});

// Catches: money in savings that is shown or used as if it were the new wallet's.
it('savings that are on stay with the wallet that signed them', async () => {
  const before = await w.saver(1_000);
  const bob = await takesAnother(before, 900);
  for (let i = 0; i < 2; i++) expect(await w.no(bob, call.SAVINGS_READ)).toBe('503 savings.wallet_unavailable');
  expect(await w.no(bob, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '950' } })).toBe('503 savings.wallet_unavailable');
  expect(await w.no(bob, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '100' } })).toBe('503 savings.wallet_unavailable');
  expect(await w.has(bob)).toBe(usd(900));
  expect(await w.has(before)).toBe(usd(200));
  expect(await w.runs(before, 'out')).toBe(0);
});
