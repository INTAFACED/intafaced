import { until } from '@intafaced/feature-test-kit';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { units, usd, World } from './support/world.js';

/**
 * Off and on again, any number of times, ends with the money earning. The waits are those a person meets. This network makes a block only when somebody
 * sends something, so its last one is older than a move may take whenever they waited: as after a night, or on a network that stood still.
 */
const [SETTLE, PAYING, MOVE] = [600, 25, 20];
let w: World;
beforeAll(async () => {
  w = await World.create({
    SAVINGS_SETTLE_SECONDS: String(SETTLE),
    SAVINGS_PAYING_SECONDS: String(PAYING),
    SAVINGS_MOVE_SECONDS: String(MOVE),
  });
  await w.start();
});
afterAll(() => w?.stop());

// Catches: "goes in now", and then nothing goes in for ten minutes and nobody says why.
it('paid from, switched off and on again: it goes in at the time that was said', async () => {
  const ada = await w.saver(1_000);
  expect(await w.fill(ada, '500')).toMatchObject({ state: 'there' });
  expect(await w.pay(ada, '500')).toBe(true);
  const { offers } = await w.switchOff(ada);
  const from = Date.parse(offers.from ?? '');
  expect(from).toBeGreaterThan(Date.now());
  expect(from).toBeLessThan(Date.now() + PAYING * 1_000);
  await w.switchOn(ada, { keep: '100' });
  const { next } = await w.look(ada, 'the time to be said', (seen) => seen.next !== null);
  expect(next).toMatchObject({ from: offers.from, again: false });
  const seen = await w.settled(ada);
  expect(await w.has(ada)).toBe(usd(100));
  expect(seen).toMatchObject({
    next: null,
    moves: [{ way: 'in', state: 'arrived' }, { because: 'off' }, { because: 'payment' }, { way: 'in' }],
  });
  const at = Date.parse(seen.moves[0]?.at ?? '');
  expect(at).toBeGreaterThanOrEqual(from);
  expect(at).toBeLessThan(from + 5_000);
});

// Catches: an old number, an old wait or a remembered "off" that holds up the next time, also when we were away in between.
it('three times over, with a restart while it is off and one while it is on: each time all of it goes in, once', async () => {
  const ben = await w.saver(1_000);
  for (const again of [1, 2, 3]) {
    expect((await w.switchOff(ben)).offers.from).toBeNull();
    if (again === 1) {
      await w.pause();
      await w.start();
    }
    await w.switchOn(ben, { keep: '200' });
    if (again === 2) {
      await w.pause();
      await w.start();
    }
    await w.settled(ben);
    expect(await w.has(ben)).toBe(usd(200));
    expect(await w.runs(ben, 'in')).toBe(again + 1);
  }
});

// Catches: ten minutes of silence and a wrong reason after the network didn't take one.
it('what the network didn’t take goes in soon after, and until then the page says that it didn’t', async () => {
  const cid = await w.saver(1_000);
  await w.chain.mint(cid.wallet.address, usd(400));
  await w.look(cid, 'the new money to be seen', (seen) => seen.next !== null);
  await w.goesInTooLate(cid, usd(400));
  const { next, moves } = await w.look(cid, 'the miss to be said', (seen) => seen.next?.again === true);
  expect(units(next?.amount ?? '0')).toBe(usd(400));
  expect(Date.parse(next?.from ?? '')).toBeLessThan(Date.now() + SETTLE * 1_000);
  expect(moves).toHaveLength(1);

  // Catches: "it should have gone in already" on a page whose money is in savings.
  const had = await w.runs(cid, 'in');
  await w.waited(cid, SETTLE);
  // What was promised for the first try is free once no block can bring it any more.
  await w.chain.finish();
  // The first of all is final by then.
  const isIn = ['arrived', 'done'];
  await w.look(cid, 'the second try to arrive', (seen) => seen.moves.filter((m) => m.way === 'in' && isIn.includes(m.state)).length > had);
  await w.rounds(cid);
  expect(await w.runs(cid, 'in')).toBe(had + 1);
  expect((await w.look(cid, 'nothing to be missing', (seen) => seen.moves[0]?.state === 'arrived')).next).toBeNull();
});

// Catches: new dollars that go in at once, on the wait of others which were spent since.
it('what the network didn’t take and they spent then is waited for no more', async () => {
  const dan = await w.saver(1_000);
  await w.chain.mint(dan.wallet.address, usd(400));
  await w.look(dan, 'the new money to be seen', (seen) => seen.next !== null);
  await w.goesInTooLate(dan, usd(400));
  await w.look(dan, 'the miss to be said', (seen) => seen.next?.again === true);
  await w.chain.finish();
  await until('what was promised to be free again', () => w.free(dan), { good: (free) => free >= usd(400) });
  expect(await w.pay(dan, '400')).toBe(true);
  await w.look(dan, 'nothing to be waited for', (seen) => seen.next === null);
});

// Catches: one answer that says of the same dollars that they are on their way and that they go in later.
it('a move that ends while the page is read is told as one thing, never as on its way and to come', async () => {
  const eve = await w.saver(1_000);
  await w.chain.mint(eve.wallet.address, usd(400));
  await w.look(eve, 'the new money to be seen', (seen) => seen.next !== null);
  const seen = await w.seenAsItEnds(eve, usd(400));
  expect(seen.moves.filter((m) => m.state === 'sending')).toHaveLength(1);
  expect(seen.next).toBeNull();
  // Whoever looks once more reads how it is now.
  expect((await w.look(eve, 'the miss to be said', (now) => now.next?.again === true)).moves).toHaveLength(1);
});
