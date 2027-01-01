import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { parseGwei } from 'viem';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { Line } from './support/line.js';
import { units, until, usd, World, type Human } from './support/world.js';

/** The network's fee rises after something went out, so it lies there. Whatever is sent after it, each dollar moves once when the line goes on. */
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
});
const theirs = (who: Human, way: 'in' | 'out') =>
  line.handed.filter((one) => one.way === way && one.who.toLowerCase() === who.wallet.address.toLowerCase());
const handed = (who: Human, way: 'in' | 'out', count: number) =>
  until(`${count} to be handed in`, () => theirs(who, way).length, { good: (now) => now >= count });
const goesOn = async () => {
  line.fee = null;
  await w.chain.automine(true);
  await w.chain.mine(1);
};
const failed = async (who: Human, way: 'in' | 'out') => {
  const all = await Promise.all(theirs(who, way).map(({ tx }) => w.chain.read.getTransactionReceipt({ hash: tx }).catch(() => null)));
  return { landed: all.filter((one) => one !== null).length, worked: all.filter((one) => one?.status === 'success').length };
};

it.each([
  ['the fee rose', HIGH, 4],
  ['the fee is enough', null, 1],
] as const)('comes out once when the line goes on: %s', async (_what, fee, tries) => {
  const ada = await w.saver(1_000, '0');
  await w.chain.automine(false);
  const id = randomUUID();
  await w.ok(ada, call.SAVINGS_FILL, { body: { id, need: '400' } });
  await handed(ada, 'out', 1);
  line.fee = fee;
  await handed(ada, 'out', tries);
  await goesOn();
  await until('it to be there', () => w.ok(ada, call.SAVINGS_FILL_READ, { at: { id } }), { good: (one) => one.state === 'there' });
  await w.chain.finish();
  const { savings } = await w.settled(ada);
  const now = await failed(ada, 'out');
  console.log(
    'OUT',
    _what,
    theirs(ada, 'out').map((one) => one.number),
    now,
  );
  expect(now.worked).toBe(1);
  expect(now.landed).toBeGreaterThanOrEqual(tries);
  expect([await w.runs(ada, 'out'), await w.has(ada)]).toEqual([1, usd(400)]);
  expect(savings).toMatchObject({ putIn: '1000', takenOut: '400' });
});

it('goes in once when the line goes on', async () => {
  const ben = await w.saver(1_000, '0');
  const before = theirs(ben, 'in').length;
  await w.chain.mint(ben.wallet.address, usd(300));
  await w.chain.automine(false);
  await handed(ben, 'in', before + 1);
  line.fee = HIGH;
  await handed(ben, 'in', before + 4);
  await goesOn();
  await until('it to have left the wallet', () => w.has(ben), { good: (has) => has === 0n });
  await w.chain.finish();
  const { savings } = await w.settled(ben);
  const now = await failed(ben, 'in');
  console.log(
    'IN',
    theirs(ben, 'in').map((one) => one.number),
    now,
  );
  expect([now.worked, await w.runs(ben, 'in'), await w.has(ben)]).toEqual([2, 2, 0n]);
  expect(savings).toMatchObject({ putIn: '1300', takenOut: '0' });
});

// What is given up can still land. So its dollars stay promised, and nothing new is decided with them before it can't.
it('given up by a freeze while it lies there, and decided anew after it: only other dollars go in beside it', async () => {
  const cid = await w.saver(1_000, '0');
  const before = theirs(cid, 'in').length;
  await w.chain.mint(cid.wallet.address, usd(300));
  await w.chain.automine(false);
  await handed(cid, 'in', before + 1);
  line.fee = HIGH;
  await handed(cid, 'in', before + 2);
  w.identity.frozen.add(cid.id);
  await w.lastMove(cid, 'it to be given up', (move) => move.gave_up === 'frozen');
  w.identity.frozen.clear();
  const stuck = theirs(cid, 'in').length;
  // Nothing goes again with the same dollars, however long it is asked.
  for (let i = 0; i < 4; i++) {
    await w.waited(cid, 3_600);
    await w.levels(cid);
  }
  expect(await w.moves(cid)).toHaveLength(2);
  // New dollars do.
  await w.chain.automine(true);
  await w.chain.automine(false);
  const minted = w.chain.mint(cid.wallet.address, usd(200));
  void minted;
  expect(theirs(cid, 'in')).toHaveLength(stuck);
  await goesOn();
  await minted;
  await until('all of it to be in', () => w.has(cid), { good: (has) => has === 0n });
  await w.chain.finish();
  const { savings } = await w.settled(cid, (inside) => inside >= usd(1_499));
  const now = await failed(cid, 'in');
  console.log(
    'GIVEN UP',
    theirs(cid, 'in').map((one) => one.number),
    now,
    await w.moves(cid),
  );
  expect([now.worked, await w.runs(cid, 'in')]).toEqual([3, 3]);
  expect(units(savings?.putIn ?? '0')).toBe(usd(1_500));
});
