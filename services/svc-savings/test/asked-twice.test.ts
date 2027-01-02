import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until, usd, World } from './support/world.js';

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
  await until('it to be there', () => w.ok(ada, call.SAVINGS_FILL_READ, { at: { id: body.id } }), {
    good: (fill) => fill.state === 'there',
  });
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

// Catches: savings that are said to be on, while the network takes nothing any more that was signed for them.
it('a yes that comes after its words ran out switches nothing on, and new words do', async () => {
  const kim = await w.person({ dollars: 500 });
  await w.look(kim, 'the network to be seen', (seen) => seen.asOf !== null && seen.savings !== null);
  const body = { id: randomUUID(), keep: '200' };
  await w.ok(kim, call.SAVINGS_WORDS, { body });
  if (w.running === null) throw new Error('nothing runs');
  const { sql } = w.running.app;
  // They had an hour. Half a minute of it is left, which is too little for the network to get them.
  await sql`UPDATE plans SET permit_until = permit_until - 3570 WHERE id = ${body.id}`;
  const { toSign } = await w.ok(kim, call.SAVINGS_WORDS, { body });
  const signatures = await w.signed(kim, toSign);
  expect(await w.no(kim, call.SAVINGS_SIGN, { at: { id: body.id }, body: { signatures } })).toMatch(/ savings\.plan_over$/);
  const [kept] = await sql`SELECT signature, for_dollars, for_shares FROM plans WHERE id = ${body.id}`;
  expect(kept).toEqual({ signature: null, for_dollars: null, for_shares: null });
  expect(await w.see(kim)).toMatchObject({ state: 'off' });
  expect(await w.has(kim)).toBe(usd(500));
  await w.switchOn(kim, { keep: '200' });
});
