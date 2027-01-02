import { lowerHex } from '@intafaced/feature-kit';
import * as call from '@intafaced/savings-contract';
import { generatePrivateKey, privateKeyToAddress } from 'viem/accounts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { PersonRow } from '../src/db.js';
import { pictureOf } from '../src/holding.js';
import { usd, World } from './support/world.js';

/** The network takes back blocks that a move was in, and what somebody signed as a stop. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

// Catches: money that goes in twice, or never again, after the network took back the blocks it was in.
it('blocks that are taken back change nothing in the end: it goes in once', async () => {
  const fay = await w.person({ dollars: 1_000 });
  await w.look(fay, 'her pool to be there', (seen) => (seen.rate?.poolLent ?? '0') !== '0');
  await w.chain.finish();
  await w.switchOn(fay, { keep: '200' });
  await w.settled(fay);
  // The permits, the move and whatever came after them.
  await w.chain.replace(4);
  await w.chain.mine(1);
  const seen = await w.settled(fay);
  expect(await w.has(fay)).toBe(usd(200));
  expect(seen.savings?.putIn).toBe('800');
  await w.chain.finish();
  await w.look(fay, 'it to be final', (now) => now.moves.every((move) => move.final));
  expect(await w.has(fay)).toBe(usd(200));
  expect(await w.runs(fay, 'in')).toBe(1);
});

// Catches: a stop that only we keep to.
it('what they sign when they switch it off holds on the network, also against us', async () => {
  const hal = await w.saver(400);
  const { toSign } = await w.ok(hal, call.SAVINGS_OFF);
  await w.ok(hal, call.SAVINGS_OFF_SIGN, { body: { signature: (await w.signed(hal, toSign))[0]?.signature } });
  await w.look(hal, 'it to hold', (seen) => seen.state === 'off' && !seen.canSignStop);
  expect(await w.running?.app.network.lowest(w.running.app.network.savings, hal.wallet.address)).toBe(
    BigInt(toSign[0]?.typedData.message.number ?? '0') + 1n,
  );
  // And it can be switched on again.
  await w.switchOn(hal, { keep: '100' });
  await w.settled(hal);
  expect(await w.has(hal)).toBeLessThanOrEqual(usd(100));
});

// Catches: "We can't see your savings" for somebody whose pool is made between two of our questions (#21223).
it('a pool that is made while we look is looked at once more', async () => {
  const ivy = await w.person({ dollars: 300 });
  await w.see(ivy);
  if (w.running === null) throw new Error('nothing runs');
  const { app } = w.running;
  const [row] = await app.sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${ivy.id}`;
  if (row === undefined) throw new Error('nobody is there');
  const pool = lowerHex(privateKeyToAddress(generatePrivateKey()));
  const real = app.network.isThere;
  let asked = 0;
  const spy = vi
    .spyOn(app.network, 'isThere')
    .mockImplementation(async (address, at) => (address === pool && ++asked === 1) || real(address, at));
  try {
    expect((await pictureOf(app, { ...row, pool }))?.position).toEqual({ shares: 0n, worth: 0n, pays: 0n, allowed: false });
    expect(asked).toBeGreaterThan(1);
  } finally {
    spy.mockRestore();
  }
});
