import { randomUUID } from 'node:crypto';
import { lowerHex } from '@intafaced/feature-kit';
import * as call from '@intafaced/savings-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Human } from './support/world.js';
import { units, usd, World } from './support/world.js';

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

const NOT_HERE = '503 savings.wallet_unavailable';
/** Nothing that is done with the wallet they have now reaches the savings at the one before it. */
async function reachesNothing(who: Human): Promise<void> {
  expect(await w.no(who, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '950' } })).toBe(NOT_HERE);
  expect(await w.no(who, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '100' } })).toBe(NOT_HERE);
}
// Catches: savings that nobody can see or switch off any more, and money of theirs that is shown or used as if it were the new wallet's.
it('savings that are on are seen at the wallet that signed them, and only it ends them', async () => {
  const before = await w.saver(1_000);
  const bob = await takesAnother(before, 900);
  // Asked, and told again from what was kept of the answer.
  for (let i = 0; i < 2; i++) {
    const seen = await w.look(bob, 'the savings at the wallet before', ({ savings }) => savings !== null);
    expect(seen).toMatchObject({ state: 'on', elsewhere: lowerHex(before.wallet.address), free: null, coming: null, spokenFor: null });
    expect(units(seen.savings?.worth ?? '0')).toBeGreaterThanOrEqual(usd(800) - 1n);
  }
  await reachesNothing(bob);
  expect([await w.has(bob), await w.has(before), await w.runs(before, 'out')]).toEqual([usd(900), usd(200), 0]);

  const { toSign, overview } = await w.ok(bob, call.SAVINGS_OFF);
  expect(overview).toMatchObject({ state: 'stopping', elsewhere: lowerHex(before.wallet.address) });
  const by = async (who: Human) => ({ body: { signature: (await w.signed(who, toSign))[0]?.signature } });
  expect(await w.no(bob, call.SAVINGS_OFF_SIGN, await by(bob))).toBe('400 savings.signature_wrong');
  await w.ok(bob, call.SAVINGS_OFF_SIGN, await by(before));
  await w.look(bob, 'all of it to be back', (seen) => seen.state === 'off' && !seen.canSignStop);
  expect(await w.has(before)).toBeGreaterThanOrEqual(usd(1_000) - 1n);
  expect(await w.has(bob)).toBe(usd(900));
  await reachesNothing(bob);
});

// Catches: money that comes out to the wallet before for a payment from the new one, because our service had just started and nobody said which is theirs.
it('until somebody has said which wallet is theirs, nothing comes out for a payment, and it can still be switched off', async () => {
  const before = await w.saver(1_000);
  await w.pause();
  w.humans.delete(before.id);
  await w.start();
  await reachesNothing(before);
  expect(await w.runs(before, 'out')).toBe(0);
  expect((await w.ok(before, call.SAVINGS_OFF)).overview.state).toBe('stopping');
});
