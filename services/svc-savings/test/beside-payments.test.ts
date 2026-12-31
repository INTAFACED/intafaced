import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until, units, usd, World } from './support/world.js';

/** A payment beside it, another level, and nobody there who knows what is promised. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

// Catches: the same dollar in a payment and on its way into savings.
it('what is promised to somebody stays in the wallet', async () => {
  const ben = await w.person({ dollars: 1_000 });
  expect(await w.promise(ben, '300')).not.toBeNull();
  await w.switchOn(ben, { keep: '200' });
  const seen = await w.settled(ben);
  expect(seen).toMatchObject({ free: '200', savings: { putIn: '500' } });
  expect(await w.has(ben)).toBe(usd(500));
});

// Catches: a level that only holds for the first time.
it('another level is one signature, and money that comes in later goes in by itself', async () => {
  const cid = await w.saver(1_000);
  const { id, toSign } = await w.ok(cid, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '600' } });
  expect(toSign.map((one) => one.part)).toEqual(['plan']);
  await w.ok(cid, call.SAVINGS_SIGN, { at: { id }, body: { signatures: await w.signed(cid, toSign) } });
  await until('cash to be there', () => w.has(cid), { good: (has) => has === usd(600) });
  await w.chain.mint(cid.wallet.address, usd(250));
  await until('what came in to go on', () => w.has(cid), { good: (has) => has === usd(600) });
  const seen = await w.settled(cid, (inside) => inside > usd(640));
  expect(units(seen.savings?.putIn ?? '0') - units(seen.savings?.takenOut ?? '0')).toBe(usd(650));
});

// Catches: savings that can't be left because another part of ours is away.
it('switched off while nobody can say what is promised, everything still comes home', async () => {
  const dan = await w.saver(600);
  await w.money.kill();
  try {
    expect(await w.no(dan, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '300' } })).toBe('503 savings.unseen');
    expect((await w.see(dan)).free).toBeNull();
    await w.ok(dan, call.SAVINGS_OFF);
    const over = await w.look(dan, 'it to be off', (seen) => seen.state === 'off');
    expect(await w.has(dan)).toBe(usd(600) + units(over.savings?.earned ?? '0'));
  } finally {
    await w.money.start();
  }
});
