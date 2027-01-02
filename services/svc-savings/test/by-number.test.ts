import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import type { Hex } from 'viem';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { beginOf, Line, only } from './support/line.js';
import { units, until, usd, World, type Human, type Order } from './support/world.js';

/**
 * Money that comes out of savings for a payment is that payment's by its number, from the question on until it is paid, refused or given up. A move can be on
 * its way for longer here than money is kept for whoever was told that it is there, as in real life.
 */
const PAYING_S = 10;
let w: World, line: Line;
beforeAll(async () => {
  w = await World.create({ SAVINGS_PAYING_SECONDS: String(PAYING_S), SAVINGS_SETTLE_SECONDS: '600' });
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
});
const asks = async (who: Human, need: string, pays: Order): Promise<string> => {
  const id = randomUUID();
  await w.ok(who, call.SAVINGS_FILL, { body: { id, need, pays: pays.nonce } });
  return id;
};
const became = (who: Human, id: string) =>
  until('it to be known what became of it', () => w.ok(who, call.SAVINGS_FILL_READ, { at: { id } }), {
    good: (one) => one.state !== 'coming',
  });
/** It is written down just before it goes out, so a test that loses it or holds it back waits until the network really has it. */
const isSent = async (who: Human): Promise<void> => {
  await w.lastMove(who, 'it to be written down', (move) => move.sent_tx !== null);
  const hash = (await w.moves(who)).at(-1)?.sent_tx;
  await until('it to be with the network', () => w.chain.read.getTransaction({ hash: hash as Hex }).catch(() => null), {
    good: (tx) => tx !== null,
  });
};
const outs = async (who: Human) =>
  (await w.see(who)).moves.filter((move) => move.way === 'out' && move.state !== 'not_done').map(({ amount }) => units(amount));
/** It went out and got lost, and goes once more after so many seconds. Everything else goes on meanwhile. */
const asksAndWaits = async (who: Human, need: string, pays: Order, seconds: number): Promise<string> => {
  await w.chain.automine(false);
  const id = await asks(who, need, pays);
  await isSent(who);
  await w.sendsAgainIn(who, seconds);
  await w.chain.forget();
  await w.chain.automine(true);
  return id;
};
/** It is with the network, and a wrong time in the newest block makes us give it up. */
const givesUp = async (who: Human, id: string): Promise<void> => {
  await isSent(who);
  line.ahead = 3_600n;
  expect(await became(who, id)).toMatchObject({ state: 'not_there' });
  line.ahead = 0n;
};

// Catches: money kept for a payment from the moment it was asked for, so that it is nobody's any more by the time it comes.
it('it takes longer to come than it is kept: the next payment brings its own all the same', async () => {
  const ada = await w.saver(1_000, '0');
  const [a, b] = [await w.order(), await w.order()];
  await w.chain.automine(false);
  const first = await asks(ada, '400', a);
  const asked = Date.now();
  await isSent(ada);
  await until('longer than it is kept', () => Date.now() - asked, { good: (ms) => ms > PAYING_S * 1_000 });
  await w.chain.automine(true);
  await w.chain.mine(1);
  expect(await became(ada, first)).toMatchObject({ state: 'there' });
  expect(await w.see(ada)).toMatchObject({ free: '400', spokenFor: '400', spokenBy: [{ pays: a.nonce, need: '400' }] });
  expect(await w.fill(ada, '400', { pays: b })).toMatchObject({ state: 'there' });
  expect(await w.runs(ada, 'out')).toBe(2);
  expect([await w.pay(ada, '400', a), await w.pay(ada, '400', b)]).toEqual([true, true]);
  // Whoever never pays doesn't keep it for ever.
  expect(await w.fill(ada, '100', { pays: await w.order() })).toMatchObject({ state: 'there' });
  expect(await w.look(ada, 'it to be free for anything', (seen) => seen.spokenFor === '0' && seen.free === '100')).toMatchObject({
    spokenBy: [],
  });
});

// Catches: one payment told from another by what it costs.
it('something else of the same amount doesn’t pay for the one that waits', async () => {
  const ben = await w.saver(1_000, '0');
  const [a, b] = [await w.order(), await w.order()];
  expect(await w.fill(ben, '200', { pays: await w.order() })).toMatchObject({ state: 'there' });
  await w.chain.mint(ben.wallet.address, usd(100));
  await w.look(ben, 'the new money to be seen', (seen) => seen.free === '300');
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(ben));
  const first = await asks(ben, '300', a);
  await stop.here;
  // Just as much, and for nobody who asked.
  expect(await w.pay(ben, '300')).toBe(true);
  // Our books stand still while the network doesn't answer, so this one waits for them.
  const second = asks(ben, '200', b);
  stop.goOn();
  for (const id of [first, await second]) expect(await became(ben, id)).toMatchObject({ state: 'there' });
  expect(await outs(ben)).toHaveLength(3);
  expect([await w.pay(ben, '300', a), await w.pay(ben, '200', b)]).toEqual([true, true]);
});
it('nor does something else pay for a part of the one whose money is there', async () => {
  const gil = await w.saver(1_000, '0');
  const [a, b] = [await w.order(), await w.order()];
  expect(await w.fill(gil, '500', { pays: a })).toMatchObject({ state: 'there' });
  expect(await w.pay(gil, '200')).toBe(true);
  await w.look(gil, 'all of it to be kept', (seen) => seen.free === '300' && seen.spokenFor === '500', PAYING_S);
  expect(await w.fill(gil, '300', { pays: b })).toMatchObject({ state: 'there' });
  expect([await w.pay(gil, '500', a), await w.pay(gil, '300', b)]).toEqual([true, true]);
  await w.look(gil, 'both to be paid', (seen) => seen.spokenFor === '0', PAYING_S);
});

// Catches: money kept for a payment that is done, because its block was taken back and came again.
it('paid, taken back and paid again in the same block: nothing is kept for it', async () => {
  const cid = await w.saver(1_000, '0');
  const a = await w.order();
  expect(await w.fill(cid, '300', { pays: a })).toMatchObject({ state: 'there' });
  await w.chain.finish();
  await w.look(cid, 'it to be final', (seen) => seen.moves.every((move) => move.final));
  expect(await w.pay(cid, '300', a)).toBe(true);
  await w.chain.replace(1);
  // It is promised, so nothing has to be kept for it twice, in a block or not.
  await w.look(cid, 'the block to be gone', (seen) => seen.free === '0' && seen.spokenFor === '0');
  await w.chain.again();
  expect(await w.has(cid)).toBe(0n);
  await w.look(cid, 'it to be paid', (seen) => seen.free === '0' && seen.spokenFor === '0');
});

// Catches: a page that was loaded anew and asks once more, and gets the money for one payment twice.
it('asked for twice, by two windows with the same payment: it comes once', async () => {
  const dan = await w.saver(1_000, '0');
  const a = await w.order();
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(dan));
  const ids = [await asks(dan, '400', a)];
  await stop.here;
  ids.push(await asks(dan, '400', a));
  expect(await w.see(dan)).toMatchObject({ spokenFor: '400' });
  stop.goOn();
  for (const id of ids) expect(await became(dan, id)).toMatchObject({ state: 'there' });
  expect(await outs(dan)).toEqual([usd(400)]);
  expect(await w.pay(dan, '400', a)).toBe(true);
  // Catches: a page of before the payment that asks once more, and takes the money for it out of savings a second time.
  expect(await w.fill(dan, '400', { pays: a })).toMatchObject({ state: 'enough', move: null });
  expect([await outs(dan), await w.has(dan)]).toEqual([[usd(400)], 0n]);
});

// Catches: a page that was loaded anew while the money is on its way, and that takes all of it out once more because there is less in the wallet by now, or
// because the payment costs more.
it.each([
  ['the wallet has less than it did', { has: 200, first: '500', out: 300, spends: '200', later: '500', rest: 200 }],
  ['it costs more', { has: 0, first: '500', out: 500, spends: null, later: '700', rest: 200 }],
] as const)(
  'asked for again while it is on its way, and %s: only the rest follows it',
  async (_what, { has, first, out, spends, later, rest }) => {
    // Enough inside for both beside each other, if nobody looked.
    const hal = await w.saver(1_300, '0');
    if (has > 0) await w.chain.mint(hal.wallet.address, usd(has));
    await w.look(hal, 'what they have to be seen', (seen) => seen.free === String(has));
    const a = await w.order();
    // It stays on its way until this has looked, however slow the machine is.
    await asksAndWaits(hal, first, a, 600);
    if (spends !== null) expect(await w.pay(hal, spends)).toBe(true);
    await w.look(hal, 'what is left to be seen', (seen) => seen.free === '0');
    expect(await w.no(hal, call.SAVINGS_FILL, { body: { id: randomUUID(), need: later, pays: a.nonce } })).toBe('503 savings.unseen');
    await w.sendsAgainIn(hal, 0);
    await w.look(hal, 'the first of it to come', (seen) => seen.free === String(out));
    expect(await became(hal, await asks(hal, later, a))).toMatchObject({ state: 'there', move: { amount: String(rest) } });
    expect(await outs(hal)).toEqual([usd(rest), usd(out)]);
    expect(await w.pay(hal, later, a)).toBe(true);
    expect(await w.has(hal)).toBe(0n);
  },
);
// Catches: money taken from under the first window, because the second one found enough in the wallet and that was long ago.
it('asked for again when the wallet has enough by now: it is there at once, and kept until the first one has come as well', async () => {
  const ida = await w.saver(1_000, '0');
  const a = await w.order();
  const first = await asksAndWaits(ida, '500', a, PAYING_S * 2);
  await w.chain.mint(ida.wallet.address, usd(500));
  await w.look(ida, 'the new money to be seen', (seen) => seen.free === '500');
  expect(await w.ok(ida, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '500', pays: a.nonce } })).toMatchObject({ state: 'enough' });
  const asked = Date.now();
  await until('longer than it is kept', () => Date.now() - asked, { good: (ms) => ms > (PAYING_S + 1) * 1_000 });
  expect(await w.see(ida)).toMatchObject({ free: '500', spokenFor: '500' });
  expect(await became(ida, first)).toMatchObject({ state: 'there' });
  expect(await outs(ida)).toEqual([usd(500)]);
  expect(await w.pay(ida, '500', a)).toBe(true);
});

// Catches: another amount that comes out under the number of one that was given up: too little for the payment, or five times as much.
it.each([
  ['less', '100', '500'],
  ['more', '500', '100'],
] as const)('the one before was for %s and was given up: each amount is exactly what was asked for', async (_what, before, need) => {
  const eva = await w.saver(1_000, '0');
  await w.chain.automine(false);
  const first = await asks(eva, before, await w.order());
  await givesUp(eva, first);
  const b = await w.order();
  const second = await asks(eva, need, b);
  await until('both to be with the network', () => w.chain.waiting(), { good: (count) => count >= 2 });
  await w.chain.automine(true);
  await w.chain.mine(1);
  expect(await became(eva, second)).toMatchObject({ state: 'there', move: { amount: need } });
  // The other one came as well. It is for no payment, and theirs to use.
  expect(await w.ok(eva, call.SAVINGS_FILL_READ, { at: { id: first } })).toMatchObject({ state: 'not_there' });
  expect(await w.see(eva)).toMatchObject({ free: '600', spokenFor: need });
  expect(await w.pay(eva, need, b)).toBe(true);
});
// Catches: the same dollars of the pool asked for twice, and "the pool ran short" about a pool that has them.
it('what one that was given up could still take isn’t promised to another', async () => {
  const fay = await w.saver(1_000, '0');
  await w.chain.automine(false);
  const first = await asks(fay, '700', await w.order());
  await givesUp(fay, first);
  expect(await w.no(fay, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '400', pays: (await w.order()).nonce } })).toBe(
    '503 savings.unseen',
  );
  // It gets lost, so it holds nothing any more.
  await w.chain.forget();
  await w.chain.automine(true);
  const b = await w.order();
  const ask = () => w.ask(fay, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '400', pays: b.nonce } });
  await until('the way to be free', ask, { good: ({ status }) => status === 200 });
  await until('it to come', () => w.has(fay), { good: (has) => has === usd(400) });
  expect(await w.runs(fay, 'out')).toBe(1);
  expect(await w.pay(fay, '400', b)).toBe(true);
});
