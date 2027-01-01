import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { createTestClient, http, parseGwei, parseTransaction, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { beginOf, Line, only, type Handed } from './support/line.js';
import { until, usd, World, type Human } from './support/world.js';

/** The network's fee rises after something went out, so it lies there. Whatever is sent then, each dollar moves once when the line goes on. */
let w: World, line: Line;
const HIGH = parseGwei('50');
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
  w.identity.frozen.clear();
  await w.chain.automine(true);
  // What the test before made dear is cheap again.
  await block(parseGwei('1'));
});
/** The next block costs so much, and only what offers enough gets in. */
const block = async (fee = HIGH) => {
  const anvil = createTestClient({ chain: baseSepolia, mode: 'anvil', transport: http(w.chain.url) });
  await anvil.setNextBlockBaseFeePerGas({ baseFeePerGas: fee });
  await w.chain.mine(1);
};
const handed = (who: Human, way: 'in' | 'out'): readonly Handed[] =>
  line.handed.filter((one) => one.way === way && one.who.toLowerCase() === who.wallet.address.toLowerCase());
const handsIn = async (who: Human, way: 'in' | 'out', count: number): Promise<readonly Handed[]> => {
  await until(`${count} to be handed in`, () => handed(who, way).length, { good: (now) => now >= count });
  return handed(who, way);
};
/** New money of theirs is about to go in, and from now on nothing gets into a block by itself. */
const goingIn = async (who: Human, dollars: number): Promise<void> => {
  const stop = line.stopAt('eth_sendRawTransaction', beginOf('putIn'), ...only(who, usd(dollars)));
  await w.chain.mint(who.wallet.address, usd(dollars));
  await stop.here;
  await w.chain.automine(false);
  stop.goOn();
};
const receipt = (tx: Hex) => w.chain.read.getTransactionReceipt({ hash: tx }).catch(() => null);
/** Its next tries are due at once, and the service has made them. */
const triesAgain = async (who: Human) => {
  const app = w.running?.app;
  if (app === undefined) throw new Error('nothing runs');
  for (let i = 0; i < 3; i++) {
    await w.sendsAgainIn(who, -60);
    for (let rounds = 0; rounds < 2; rounds++) {
      const before = app.sawAt;
      await until('a round of ours', () => app.sawAt, { good: (at) => at > before, everyMs: 5 });
    }
  }
};
const asks = async (who: Human, need: string): Promise<string> => {
  const id = randomUUID();
  await w.ok(who, call.SAVINGS_FILL, { body: { id, need } });
  return id;
};
const isThere = (who: Human, id: string) =>
  until('it to be there', () => w.ok(who, call.SAVINGS_FILL_READ, { at: { id } }), { good: (one) => one.state === 'there' });

// Catches: the same money out of savings as often as it was tried, once the line goes on. The node that answers doesn't know the first one, so each try stands
// behind the last one and all of them get into a block.
it('tried again behind itself, all of them land and it comes out once', async () => {
  const ada = await w.saver(1_000, '0');
  line.isBlind = true;
  await w.chain.automine(false);
  const id = await asks(ada, '400');
  const all = await handsIn(ada, 'out', 4);
  expect(new Set(all.map((one) => one.number)).size).toBe(all.length);
  await w.chain.automine(true);
  await w.chain.mine(1);
  await isThere(ada, id);
  const became = await Promise.all(all.map((one) => receipt(one.tx)));
  expect(became.map((one) => one?.status).sort()).toEqual(['reverted', 'reverted', 'reverted', 'success']);
  await w.chain.finish();
  expect([await w.runs(ada, 'out'), await w.has(ada)]).toEqual([1, usd(400)]);
  expect((await w.see(ada)).savings).toMatchObject({ putIn: '1000', takenOut: '400' });
});

// Catches: each try behind the last one, so that everybody's savings stand still until the fee falls, and a fee more for each of them.
it.each([
  ['in', 'the fee rose'],
  ['out', 'the fee rose'],
  ['in', 'the fee is enough'],
  ['out', 'the fee is enough'],
] as const)('goes %s once, in its own place: %s', async (way, fee) => {
  const ben = await w.saver(1_000, '0');
  const had = way === 'in' ? 1 : 0;
  if (way === 'in') await goingIn(ben, 300);
  else await w.chain.automine(false);
  const id = way === 'out' ? await asks(ben, '300') : null;
  const [first] = (await handsIn(ben, way, had + 1)).slice(had);
  if (first === undefined) throw new Error('nothing was handed in');
  const isRisen = fee === 'the fee rose';
  if (isRisen) line.fee = HIGH;
  await triesAgain(ben);
  const all = handed(ben, way).slice(had);
  expect(all.map((one) => one.number)).toEqual(isRisen ? [first.number, first.number] : [first.number]);
  if (isRisen) {
    expect(all[1]?.most).toBeGreaterThan(HIGH);
    // The same move of the same person: only what it offers is different.
    expect(parseTransaction(all[1]?.raw ?? '0x').data).toBe(parseTransaction(first.raw).data);
    await expect(w.chain.read.sendRawTransaction({ serializedTransaction: first.raw })).rejects.toThrow();
  }
  await block(isRisen ? HIGH : parseGwei('1'));
  expect((await receipt(all.at(-1)?.tx ?? '0x'))?.status).toBe('success');
  if (isRisen) {
    expect(await receipt(first.tx)).toBeNull();
    await expect(w.chain.read.sendRawTransaction({ serializedTransaction: first.raw })).rejects.toThrow(/nonce/i);
  }
  if (id !== null) await isThere(ben, id);
  expect([await w.runs(ben, way), await w.has(ben)]).toEqual([had + 1, way === 'in' ? 0n : usd(300)]);
});

// Catches: everybody's savings held up by a move that nobody sends any more, because its owner froze their account and it offers too little.
it('given up while it lies there: its place goes to nothing, those behind it get in, and the same money goes in once after the thaw', async () => {
  const [cid, dan] = [await w.saver(1_000, '0'), await w.saver(1_000, '0')];
  await goingIn(cid, 300);
  const [first] = (await handsIn(cid, 'in', 2)).slice(1);
  if (first === undefined) throw new Error('nothing was handed in');
  w.identity.frozen.add(cid.id);
  await w.lastMove(cid, 'it to be given up', (move) => move.gave_up === 'frozen');
  line.fee = HIGH;
  const id = await asks(dan, '200');
  const [his] = await handsIn(dan, 'out', 1);
  expect(his?.number).toBeGreaterThan(first.number);
  await until('its place to be given away', () => w.chain.read.getTransaction({ hash: first.tx }).catch(() => null), {
    good: (one) => one === null,
  });
  // As long as no block says so, it could still get in. So its dollars stay promised, and nothing new is decided with them after the thaw.
  w.identity.frozen.clear();
  const thawed = Date.now();
  await until('the wait after the thaw to be over', () => Date.now() - thawed, { good: (ms) => ms > 2_000 });
  for (let i = 0; i < 2; i++) {
    await w.waited(cid, 3_600);
    await w.levels(cid);
  }
  expect([handed(cid, 'in').length, (await w.moves(cid)).length]).toEqual([2, 2]);
  await block();
  await isThere(dan, id);
  expect([await w.has(dan), await receipt(first.tx)]).toEqual([usd(200), null]);
  await expect(w.chain.read.sendRawTransaction({ serializedTransaction: first.raw })).rejects.toThrow(/nonce/i);

  line.fee = null;
  await w.chain.automine(true);
  await until('it to go in after all', () => w.has(cid), { good: (has) => has === 0n });
  expect(await w.runs(cid, 'in')).toBe(2);
});
