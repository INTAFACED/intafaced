import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { usd, World } from './support/world.js';

/** Answers that get lost, two devices, and somebody who asks about what is another’s. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

// Catches: money that comes out twice because an answer was lost or somebody has two devices.
it('asked again after a lost answer, and from two devices at once, it comes out once', async () => {
  const ada = await w.saver(1_000);
  const line = await w.losingAnswers();
  const body = { id: randomUUID(), need: '500' };
  await expect(w.ask(ada, call.SAVINGS_FILL, { body, by: line })).rejects.toThrow();
  const again = await Promise.all([1, 2, 3].map(() => w.ok(ada, call.SAVINGS_FILL, { body })));
  expect(new Set(again.map((fill) => fill.move?.id)).size).toBe(1);
  expect(await w.no(ada, call.SAVINGS_FILL, { body: { ...body, need: '501' } })).toBe('409 savings.id_used');
  // Both of these need no more than what is on its way or there already.
  const others = await Promise.all(['400', '500'].map((need) => w.fill(ada, need)));
  expect(others.every((fill) => fill.state === 'there' || fill.state === 'enough')).toBe(true);
  expect(await w.has(ada)).toBe(usd(700));
  expect(await w.runs(ada, 'out')).toBe(1);
});

// Catches: somebody who sees or moves what is another's.
it('nobody sees or moves what is somebody else’s', async () => {
  const [ada, eve] = [await w.saver(500), await w.saver(500)];
  const { id } = await w.fill(ada, '300');
  expect(await w.no(eve, call.SAVINGS_FILL_READ, { at: { id } })).toBe('404 savings.not_found');
  const plan = await w.ok(ada, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '100' } });
  const signatures = await w.signed(ada, plan.toSign);
  expect(await w.no(eve, call.SAVINGS_SIGN, { at: { id: plan.id }, body: { signatures } })).toBe('404 savings.not_found');
  expect(await w.no(ada, call.SAVINGS_SIGN, { at: { id: plan.id }, body: { signatures: await w.signed(eve, plan.toSign) } })).toBe(
    '400 savings.signature_wrong',
  );
  const hers = new Set((await w.see(ada)).moves.map((move) => move.id));
  expect((await w.see(eve)).moves.some((move) => hers.has(move.id))).toBe(false);
  expect(await w.no(null, call.SAVINGS_READ)).toMatch(/^401 /);
});
