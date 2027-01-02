import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { encodeFunctionData, parseAbi } from 'viem';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { USD } from './support/chain.js';
import { beginOf, Line, only } from './support/line.js';
import { until, usd, World, type Human, type Order } from './support/world.js';

/** Each payment has its own share of what comes out of savings, and "it is there" is said about all that it needs. */
let w: World, line: Line;
/** Longer than the service waits before it looks again. */
const LOOK_MS = 400;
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
afterEach(() => line.clear());
const asks = async (who: Human, need: string, pays?: Order): Promise<string> => {
  const id = randomUUID();
  await w.ok(who, call.SAVINGS_FILL, { body: { id, need, ...(pays && { pays: pays.nonce }) } });
  return id;
};
/** So many payments, each with a number of its own, as the app has them before it asks for the money. */
const orders = async <const T extends readonly unknown[]>(...of: T): Promise<{ [I in keyof T]: Order }> =>
  (await Promise.all(of.map(() => w.order()))) as { [I in keyof T]: Order };
/**
 * Until the service has asked the network a second time what has come for this payment, so it waits. Or until it has its answer. `round`: where the rounds
 * are made by hand, they go on as they do in life. Without one the service never hears of a block that came after the last of them, and only says again.
 */
async function looksTwice(its: Promise<unknown>, round?: () => Promise<void>): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const look = line.stopAt('eth_call', beginOf('broughtBack'));
    const looked = Promise.race([look.here, its]).then(() => true);
    let [going, asked] = [Promise.resolve(), 0];
    const hasLooked = async (): Promise<boolean> => {
      // One that looks at the network itself may be held up here too. So nobody waits for it before that is let go.
      if (asked++ > 0) going = going.then(round);
      return Promise.race([looked, going.then(() => false)]);
    };
    if (round === undefined) await looked;
    else await until('it to look again', hasLooked, { good: (has) => has, everyMs: LOOK_MS });
    look.goOn();
    await going;
  }
}
/** As `asks`. A machine can take longer for the rounds than an answer waits. Then it hears "try again in a moment", and asks again under the same id. */
const keepsAsking = async (who: Human, need: string, pays?: Order): Promise<string> => {
  const id = randomUUID();
  const answer = () => w.ask(who, call.SAVINGS_FILL, { body: { id, need, ...(pays && { pays: pays.nonce }) } });
  const last = await until('an answer', answer, { good: ({ json }) => !JSON.stringify(json).includes('"savings.unseen"') });
  expect(last).toMatchObject({ status: 200 });
  return id;
};
const became = (who: Human, id: string) =>
  until('it to be known what became of it', () => w.ok(who, call.SAVINGS_FILL_READ, { at: { id } }), {
    good: (one) => one.state !== 'coming',
  });

// Catches: two windows that both read "pay now" about the same dollars.
it('two at once: each has its own, and both can be paid', async () => {
  const ada = await w.saver(500, '0');
  const [a, b] = await orders('a', 'b');
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(ada));
  const ids = [await asks(ada, '250', a)];
  await stop.here;
  // Whoever looks at a third one reads how much of the wallet and of what is coming isn't for them.
  // What is coming out for the first one can't come back a second time.
  expect(await w.see(ada)).toMatchObject({ free: '0', spokenFor: '250', savings: { canLeaveNow: '250', why: 'on_its_way' } });
  ids.push(await asks(ada, '250', b));
  const [of, and] = [a, b].map(({ nonce }) => ({ pays: nonce, need: '250' }));
  expect(await w.see(ada)).toMatchObject({ spokenFor: '500', spokenBy: [of, and] });
  stop.goOn();
  for (const id of ids) expect(await became(ada, id)).toMatchObject({ state: 'there' });
  expect(await w.see(ada)).toMatchObject({ free: '500', spokenFor: '500' });
  expect(await w.has(ada)).toBe(usd(500));
  expect(await w.pay(ada, '250', a)).toBe(true);
  // Catches: a page that takes off as its own what nobody keeps for it any more, and offers what the other one still needs.
  expect(await w.look(ada, 'the first one to be paid', (seen) => seen.spokenFor === '250')).toMatchObject({ spokenBy: [and] });
  expect(await w.pay(ada, '250', b)).toBe(true);
  await w.look(ada, 'both to be paid', (seen) => seen.spokenFor === '0');
});
it('two at once, and only one of them can be paid: the second is told so', async () => {
  const ben = await w.saver(350, '0');
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(ben));
  const first = await asks(ben, '250');
  await stop.here;
  expect(await w.no(ben, call.SAVINGS_FILL, { body: { id: randomUUID(), need: '250' } })).toBe('409 savings.not_enough');
  const second = await asks(ben, '100');
  stop.goOn();
  for (const id of [first, second]) expect(await became(ben, id)).toMatchObject({ state: 'there' });
  expect([await w.pay(ben, '250'), await w.pay(ben, '100')]).toEqual([true, true]);
});
// Catches: a second window that is told of the dollars the first one is just about to pay with, and money brought out again for what was paid long ago.
it('the first one has its money and hasn’t paid yet: the second one brings its own, and after a payment nothing more than it needs', async () => {
  const fay = await w.saver(1_000, '0');
  const [a, b] = await orders('a', 'b');
  expect(await w.fill(fay, '300', { pays: a })).toMatchObject({ state: 'there' });
  expect(await w.fill(fay, '200', { pays: b })).toMatchObject({ state: 'there' });
  expect(await w.has(fay)).toBe(usd(500));
  expect([await w.pay(fay, '300', a), await w.pay(fay, '200', b)]).toEqual([true, true]);
  expect(await w.fill(fay, '100')).toMatchObject({ state: 'there' });
  expect(await w.has(fay)).toBe(usd(100));
});
// Catches: "it is there" about money that somebody else was promised before, once less lies in the wallet than was promised.
it('they moved away what was promised to a shop: savings bring that as well, and both can be paid', async () => {
  const jon = await w.saver(1_000, '0');
  const [a] = await orders('a');
  expect(await w.fill(jon, '400', { pays: a })).toMatchObject({ state: 'there' });
  const promised = await w.promise(jon, '400', a);
  const transfer = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);
  await w.chain.as(jon.wallet, USD, encodeFunctionData({ abi: transfer, args: [`0x${'7e'.repeat(20)}`, usd(300)] }));
  expect(await w.fill(jon, '200')).toMatchObject({ state: 'there' });
  expect(await w.pay(jon, '200')).toBe(true);
  if (promised === null) throw new Error('the first one was refused');
  await w.collect(jon, '400', promised);
  await w.settled(jon, (inside) => inside > usd(99));
});
// Catches: something else they paid in between, taken for the payment that the money in the wallet is still waiting for.
it('something else that they paid doesn’t pay for the first of two', async () => {
  const ivy = await w.saver(1_000, '0');
  const [a, b, c] = await orders('a', 'b', 'c');
  expect(await w.fill(ivy, '200', { pays: a })).toMatchObject({ state: 'there' });
  expect(await w.pay(ivy, '200', a)).toBe(true);
  await w.chain.mint(ivy.wallet.address, usd(150));
  expect(await w.pay(ivy, '100')).toBe(true);
  expect(await w.fill(ivy, '300', { pays: b })).toMatchObject({ state: 'there' });
  expect(await w.fill(ivy, '200', { pays: c })).toMatchObject({ state: 'there' });
  expect([await w.pay(ivy, '300', b), await w.pay(ivy, '200', c)]).toEqual([true, true]);
});
// Catches: a no about money that is there, because somebody began a payment before and let it be.
it('they let the first one be: what lies in the wallet for it can pay the next', async () => {
  const gus = await w.saver(500, '0');
  expect(await w.fill(gus, '500')).toMatchObject({ state: 'there' });
  expect(await w.fill(gus, '400')).toMatchObject({ state: 'enough' });
  expect(await w.pay(gus, '400')).toBe(true);
});
// Catches: money kept back for a payment that was told no, so that one of the next two reads "it is there" about the same dollars as the other.
it('told no, and it came after all: it is there for the next two, and both can be paid', async () => {
  const lea = await w.saver(1_000, '0');
  await w.chain.automine(false);
  const id = await asks(lea, '400');
  await w.lastMove(lea, 'it to be sent', (move) => move.sent_tx !== null);
  line.ahead = 3_600n;
  expect(await became(lea, id)).toMatchObject({ state: 'not_there' });
  line.ahead = 0n;
  await w.chain.automine(true);
  await w.chain.mine(1);
  await until('it to come after all', () => w.has(lea), { good: (has) => has === usd(400) });
  // Said for good: nobody keeps it for this payment any more, so nobody may read "pay now" about it either.
  await w.look(lea, 'it to be listed', (seen) => seen.moves[0]?.state === 'arrived');
  expect(await w.ok(lea, call.SAVINGS_FILL_READ, { at: { id } })).toMatchObject({
    state: 'not_there',
    move: { state: 'arrived', why: 'ran_out' },
  });
  for (const need of ['500', '500']) expect(await w.fill(lea, need)).toMatchObject({ state: 'there' });
  expect([await w.pay(lea, '500'), await w.pay(lea, '500')]).toEqual([true, true]);
});
// Catches: the money of the first of two that is told to the second as well, because it was kept for one they had let be before.
it('they let one be and begin two others that take all they have: both can be paid', async () => {
  const max = await w.saver(1_000, '0');
  for (const need of ['400', '500', '500']) expect(await w.fill(max, need)).toMatchObject({ state: 'there' });
  expect([await w.pay(max, '500'), await w.pay(max, '500')]).toEqual([true, true]);
});
// Catches: a move for each payment where one brings enough for both.
it('what comes back to stay ready in the wallet serves the second one, as far as it goes', async () => {
  const cid = await w.saver(1_000);
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(cid));
  const first = await asks(cid, '300');
  await stop.here;
  const [second, third] = [await asks(cid, '150'), await asks(cid, '100')];
  stop.goOn();
  for (const id of [first, second, third]) expect(await became(cid, id)).toMatchObject({ state: 'there' });
  expect(await w.runs(cid, 'out')).toBe(2);
  for (const amount of ['300', '150', '100']) expect(await w.pay(cid, amount)).toBe(true);
});

// Catches: "you don't have enough" about money that is there, half of it on its way out already and half still to be asked for.
it('two that need all they have together: the second gets what comes anyway and the rest, and both can be paid', async () => {
  const ron = await w.saver(1_000);
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(ron));
  const first = await asks(ron, '500');
  await stop.here;
  const second = keepsAsking(ron, '500');
  await looksTwice(second);
  stop.goOn();
  for (const id of [first, await second]) expect(await became(ron, id)).toMatchObject({ state: 'there' });
  expect([await w.pay(ron, '500'), await w.pay(ron, '500')]).toEqual([true, true]);
});

// Catches: "it is there" about money that never came, because the pool had less when it was asked.
it('switched off, and the pool has less than the payment needs: what came is theirs, and the payment is told no', async () => {
  const dan = await w.saver(500, '0');
  await w.withPool(dan, async (keeps) => {
    const stop = line.stopAt('eth_estimateGas', beginOf('bringAll'), ...only(dan));
    await w.ok(dan, call.SAVINGS_OFF);
    await stop.here;
    const id = await asks(dan, '300');
    await keeps(100);
    stop.goOn();
    expect(await became(dan, id)).toMatchObject({ state: 'not_there', move: { why: 'pool_short', state: 'arrived' } });
  });
  expect(await w.has(dan)).toBe(usd(100));
});
// Catches: a payment turned down by a pool that has enough for it, because more was asked for than it needs.
it.each([
  ['all of the savings', '700', 'bringAll'],
  ['a part of them', '2000', 'bringBack'],
] as const)('the pool has enough for the payment and not for what stays ready: it is paid. Asked for %s', async (_what, dollars, name) => {
  const eva = await w.saver(Number(dollars));
  await w.withPool(eva, async (keeps) => {
    const stop = line.stopAt('eth_estimateGas', beginOf(name), ...only(eva));
    const id = await asks(eva, '600');
    await stop.here;
    await keeps(490);
    stop.goOn();
    expect(await became(eva, id)).toMatchObject({ state: 'there' });
  });
  expect(await w.has(eva)).toBe(usd(690));
  expect(await w.runs(eva, 'out')).toBe(1);
  expect(await w.pay(eva, '600')).toBe(true);
});

// Catches: money that a payment is told is still coming, when it has come and is in what the wallet has free already.
it('what was paid and what comes back for it land in one block, and a node’s clock is wrong: the next payment brings its own', async () => {
  const ivy = await w.saver(1_000);
  await w.chain.automine(false);
  const paid = await w.promise(ivy, '150');
  if (paid === null) throw new Error('the payment was refused');
  const isPaid = w.collect(ivy, '150', paid);
  const isHanded = () => line.handed.some((one) => one.way === 'out' && one.who.toLowerCase() === ivy.wallet.address.toLowerCase());
  await until('both to wait for a block', async () => isHanded() && (await w.chain.waiting()) >= 2, { good: (are) => are });
  line.ahead = 60n;
  await w.look(ivy, 'the wrong time to be believed', (seen) => Date.parse(seen.asOf?.at ?? '') > Date.now() + 30_000);
  await w.roundsByHand(async (round) => {
    line.ahead = 0n;
    await w.chain.automine(true);
    await w.chain.mine(1);
    await isPaid;
    // As much as before: 150 went, and 150 came.
    expect(await w.has(ivy)).toBe(usd(200));
    const stop = line.stopAt('eth_call', beginOf('broughtBack'));
    const id = asks(ivy, '230');
    // It looks once before our books know of the new block.
    await Promise.race([stop.here, id]);
    stop.goOn();
    await round();
    const its = await id;
    await round();
    await round();
    expect(await w.ok(ivy, call.SAVINGS_FILL_READ, { at: { id: its } })).toMatchObject({ state: 'there' });
    expect(await w.pay(ivy, '230')).toBe(true);
  });
});

// Catches: the same dollars told to two payments, because one that is paid long since still counts as waiting for its money after a block was taken back.
it('paid, and the block that its money came in is taken back: the next two need nearly everything, and both can be paid', async () => {
  const kim = await w.saver(1_000);
  const [a, b, c] = await orders('a', 'b', 'c');
  const newest = async () => (await w.chain.read.getBlock()).number;
  const before = await newest();
  expect(await w.fill(kim, '300', { pays: a })).toMatchObject({ state: 'there' });
  await w.roundsByHand(async (round) => {
    // Or the first round puts $400 away as soon as their wait is over, and how soon that is depends on how fast this machine is.
    await w.putsNothingAway(kim);
    await w.chain.mint(kim.wallet.address, usd(400));
    expect(await w.pay(kim, '300', a)).toBe(true);
    await round();
    // All since then, the block that the money came in too. On a slow machine others lie between them.
    await w.chain.replace(Number((await newest()) - before));
    // It goes out again only later. The payment is in a block again before that.
    await w.sendsAgainIn(kim, 60);
    await w.chain.again();
    expect(await w.has(kim)).toBe(usd(300));
    await round();
    const first = await asks(kim, '500', b);
    await round();
    await round();
    const second = keepsAsking(kim, '590', c);
    await looksTwice(second, round);
    await w.sendsAgainIn(kim, -60);
    await round();
    await round();
    const id = await second;
    // How many rounds it takes until the network has it and our books show it depends on the machine as well.
    const states = async () => {
      await round();
      return Promise.all([first, id].map(async (one) => (await w.ok(kim, call.SAVINGS_FILL_READ, { at: { id: one } })).state));
    };
    const all = await until('both to have their money', states, { good: (them) => them.every((state) => state !== 'coming') });
    for (const state of all) expect(state).toMatch(/^(there|enough)$/);
    expect([await w.pay(kim, '500', b), await w.pay(kim, '590', c)]).toEqual([true, true]);
  });
});
