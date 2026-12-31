import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until, units, usd, World, type Human } from './support/world.js';

/** What goes wrong around a person's savings: answers that get lost, two devices, two services, a payment beside it, blocks that are taken back. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

const saver = async (dollars: number, keep = '200'): Promise<Human> => {
  const who = await w.person({ dollars });
  await w.switchOn(who, { keep });
  await w.settled(who);
  return who;
};
/** How often our contract moved their money, on the network itself. */
const runs = async (who: Human, way: 'in' | 'out'): Promise<number> => {
  const { network } = w.running?.app ?? {};
  if (network === undefined) throw new Error('nothing runs');
  const logs = await network.happened([], { fromBlock: 0n, toBlock: (await network.head()).newest.number });
  return logs.filter((one) => one.kind === 'run' && one.way === way && one.wallet === who.wallet.address.toLowerCase()).length;
};

// Catches: money that comes out twice because an answer was lost or somebody has two devices.
it('asked again after a lost answer, and from two devices at once, it comes out once', async () => {
  const ada = await saver(1_000);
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
  expect(await runs(ada, 'out')).toBe(1);
});

// Catches: somebody who sees or moves what is another's.
it('nobody sees or moves what is somebody else’s', async () => {
  const [ada, eve] = [await saver(500), await saver(500)];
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
  const cid = await saver(1_000);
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
  const dan = await saver(600);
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
  expect(await runs(fay, 'in')).toBe(1);
});

// Catches: two services of ours that both move the same money.
it('two services side by side move it once, and either knows what the other was asked', async () => {
  const other = await w.another();
  try {
    const gil = await saver(1_000);
    expect(await runs(gil, 'in')).toBe(1);
    const body = { id: randomUUID(), need: '500' };
    const both = await Promise.all([w.url, other.url].map((by) => w.ok(gil, call.SAVINGS_FILL, { body, by })));
    expect(both[0]?.move?.id).toBe(both[1]?.move?.id);
    await until('it to be there', () => w.ok(gil, call.SAVINGS_FILL_READ, { at: { id: body.id }, by: other.url }), {
      good: (fill) => fill.state === 'there',
    });
    expect(await runs(gil, 'out')).toBe(1);
  } finally {
    await other.running.close();
  }
});

// Catches: a stop that only we keep to.
it('what they sign when they switch it off holds on the network, also against us', async () => {
  const hal = await saver(400);
  const { toSign } = await w.ok(hal, call.SAVINGS_OFF);
  await w.ok(hal, call.SAVINGS_OFF_SIGN, { body: { signature: (await w.signed(hal, toSign))[0]?.signature } });
  await w.look(hal, 'it to hold', (seen) => seen.state === 'off' && !seen.canSignStop);
  expect(await w.running?.app.network.lowest(hal.wallet.address)).toBe(BigInt(toSign[0]?.typedData.message.number ?? '0') + 1n);
  // And it can be switched on again.
  await w.switchOn(hal, { keep: '100' });
  await w.settled(hal);
  expect(await w.has(hal)).toBeLessThanOrEqual(usd(100));
});
