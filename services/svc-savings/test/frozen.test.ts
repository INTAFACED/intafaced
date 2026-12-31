import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { beginOf, Line, only } from './support/line.js';
import { units, until, usd, World, type Human } from './support/world.js';

/** Somebody froze their account: nothing of theirs moves by itself, and what they ask for themselves still brings their money back to them. */
let w: World, line: Line;
beforeAll(async () => {
  w = await World.create();
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});
afterEach(async () => {
  line.clear();
  await w.chain.automine(true);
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

type Then = Awaited<ReturnType<World['moves']>>[number];
/** The first question about this person that comes in once something new is about to go in and is like this. */
async function whenAsked(who: Human, isLike: (move: Then) => boolean, then: () => void): Promise<void> {
  const before = (await w.moves(who)).length;
  let isDone = false;
  w.identity.asked = async (id) => {
    if (isDone || id !== who.id) return;
    const [last] = (await w.moves(who)).slice(before);
    if (last === undefined || last.way !== 'in' || last.over !== null || !isLike(last)) return;
    isDone = true;
    then();
  };
}
// Catches: an answer from when it was decided, kept until it goes out. Whoever freezes in between is too late for nothing.
it.each([
  ['once it is decided', (move: Then) => move.sent_tx === null],
  ['once it is written down as sent, before the network has it', (move: Then) => move.sent_tx !== null],
] as const)('asks again right before it goes out: %s', async (_when, isLike) => {
  const ben = await w.saver(1_000);
  await whenAsked(ben, isLike, () => w.identity.frozen.add(ben.id));
  await w.chain.mint(ben.wallet.address, usd(400));
  await w.lastMove(ben, 'it to be over', (move) => move.over === 'frozen');
  await w.rounds(ben);
  expect((await w.moves(ben)).at(-1)).toMatchObject({ way: 'in', over: 'frozen', sent_tx: null });
  expect(await w.has(ben)).toBe(usd(600));
  expect(await w.runs(ben, 'in')).toBe(1);
  // What had been promised for it is free again at once, for whatever they pay themselves.
  await until('what was promised to be free again', () => w.free(ben), { good: (free) => free >= usd(600) });
  expect(await w.promise(ben, '600')).not.toBeNull();
});

// Catches: a move that hangs over a freeze and goes out by itself once the account is open again.
it('what the network had and forgot before a freeze isn’t sent again after it', async () => {
  const eli = await w.saver(1_000);
  const stop = line.stopAt('eth_sendRawTransaction', beginOf('putIn'), ...only(eli, usd(400)));
  await w.chain.mint(eli.wallet.address, usd(400));
  await stop.here;
  await w.chain.automine(false);
  stop.goOn();
  w.identity.frozen.add(eli.id);
  await w.lastMove(eli, 'it to be given up', (move) => move.gave_up === 'frozen');
  await w.chain.forget();
  await w.chain.automine(true);
  w.identity.frozen.clear();
  await w.waited(eli, 3_600);
  await w.levels(eli);
  expect(await w.has(eli)).toBe(usd(600));
  expect(await w.runs(eli, 'in')).toBe(1);
  // Once it can't happen any more the same money is asked about anew, and goes in once.
  await w.chain.wait(300n);
  await w.chain.finish();
  await w.settled(eli, (inside) => inside > usd(1_190));
  expect((await w.moves(eli)).map((move) => move.over)).toEqual([null, 'frozen', null]);
  expect(await w.has(eli)).toBe(usd(200));
});

// Catches: a wait that goes on over the freeze, so that the money leaves in the very second the account is open again.
it('after the thaw it waits as if the money had just come, also the first time', async () => {
  const deb = await w.person({ dollars: 1_000 });
  await w.look(deb, 'the network to be seen', (seen) => seen.asOf !== null && seen.savings !== null);
  const { id, toSign } = await w.ok(deb, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '200' } });
  w.identity.asked = async (who) => {
    if (who === deb.id && (await w.hasSigned(deb))) w.identity.frozen.add(deb.id);
  };
  await w.ok(deb, call.SAVINGS_SIGN, { at: { id }, body: { signatures: await w.signed(deb, toSign) } });
  await until('the freeze to be noticed', () => w.held(deb), { good: (at) => at !== null });
  await w.waited(deb, 3_600);
  await w.rounds(deb);
  // The last time that they were told of the freeze.
  let told = 0;
  w.identity.asked = (who) => {
    if (who === deb.id && w.identity.frozen.has(who)) told = Date.now();
  };
  await until('the freeze to be told once more', () => told, { good: (at) => at > 0 });
  w.identity.frozen.clear();
  await w.settled(deb);
  const [first] = (await w.see(deb)).moves.filter((move) => move.way === 'in').slice(-1);
  expect(Date.parse(first?.at ?? '')).toBeGreaterThanOrEqual(told + 1_000);
});

// Catches: money laid aside for a move that nobody may send.
it('nobody can say it any more in the moment it is decided: nothing is laid aside, and it is over', async () => {
  const hal = await w.saver(1_000);
  await whenAsked(
    hal,
    (move) => move.sent_tx === null,
    () => (w.identity.silent = true),
  );
  await w.chain.mint(hal.wallet.address, usd(400));
  await w.lastMove(hal, 'it to be over', (move) => move.over === 'ran_out');
  expect(await w.promise(hal, '600')).not.toBeNull();
  expect(await w.runs(hal, 'in')).toBe(1);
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
  // Silence is no yes either.
  w.identity.silent = true;
  expect(await w.no(fay, call.SAVINGS_SIGN, { at: { id }, body: { signatures } })).toMatch(/ savings\.unseen$/);
  w.identity.silent = false;
  expect((await w.see(fay)).state).toBe('off');
  await w.switchOn(gus, { keep: '200' });
  await w.settled(gus);
  expect(await w.has(gus)).toBe(usd(200));
});
