import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Address, Hex } from 'viem';
import { COW } from '../../src/chain/network.js';
import { readOrder } from '../../src/domain/orders.js';
import { readWallet } from '../../src/domain/plans.js';
import { outcomeOf } from '../../src/domain/outcomes.js';
import type { Sql } from '../../src/store/db.js';
import { eth, MemoryDesk, migrated, PERSON, USDC, usdc, WETH } from './desk.js';
import { MemoryChain } from './memory-chain.js';

/** Swaps and limit orders that a person signed. The signature is all that such an order needs to trade, whoever has it. */
const WALLET = PERSON.address.toLowerCase() as Address;
const DAY = 86_400;
let sql: Sql;
let chain: MemoryChain;
let desk: MemoryDesk;
beforeAll(async () => {
  sql = await migrated(inject('postgres'));
});
afterAll(() => sql?.end());
beforeEach(async () => {
  chain = new MemoryChain(BigInt(Math.floor(Date.now() / 1000)));
  desk = new MemoryDesk(chain, sql);
  chain.people.add(WALLET);
  chain.give(USDC, WALLET, usdc(1_000));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await desk.settle();
});

const buys = (seconds = DAY, amount = '100') =>
  desk.sign({ sell: USDC, buy: WETH, amount, atLeast: String((Number(amount) / 2_000) * 0.98), seconds });
const dollars = async () => (await desk.view(WALLET)).balances[0]!;
const read = (uid: string) => readOrder(desk.app, uid);
const allowed = () => chain.allowance(USDC.address, { owner: WALLET, spender: COW.vaultRelayer.address });
/** Long enough that whatever stands in a block now is final. */
const final = async () => {
  for (let i = 0; i < 90; i++) chain.goTo(chain.time + 12);
  await desk.settle();
};

// Catches: money that an order can still take, called free because the order book turned the order down after it had its signature.
describe('an order that CoW refused after it had the signature', () => {
  it('counts as needed until its owner rules it out on the chain, and that is always possible', async () => {
    desk.book.mood = 'refuses';
    const { uid } = await buys();
    await desk.settle();
    expect(await read(uid)).toMatchObject({ state: 'refused', mayStillTrade: true, settled: false });
    expect(await outcomeOf(desk.app, WALLET, uid)).toMatchObject({ outcome: 'placed' });
    expect(await dollars()).toMatchObject({ allowedForOrders: '100', neededForOrders: '100', orderApproval: 'right' });

    // The next one is allowed on top of it, so neither trades on the permission of the other.
    desk.book.mood = 'takes';
    await buys(DAY, '300');
    expect(await allowed()).toBe(usdc(400));

    const { steps } = await desk.ruledOut(uid as Hex);
    for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.settle();
    expect(await read(uid)).toMatchObject({ state: 'cancelled', mayStillTrade: false, settled: false });
    expect(await dollars()).toMatchObject({ neededForOrders: '300', orderApproval: 'high' });
    const { order, owner } = desk.book.signed.get(uid as Hex)!;
    expect(chain.settleSigned(order, owner)).toBe(false);
    await final();
    expect(await read(uid)).toMatchObject({ state: 'cancelled', settled: true });
  });

  it('that somebody filled all the same has traded, and says so with its amounts', async () => {
    desk.book.mood = 'refuses';
    const { uid } = await buys();
    await desk.settle();
    const { order, owner } = desk.book.signed.get(uid as Hex)!;
    expect(chain.settleSigned(order, owner)).toBe(true);
    await desk.settle();
    expect(await read(uid)).toMatchObject({ state: 'filled', mayStillTrade: false, fill: { sold: '100' } });
    expect(await dollars()).toMatchObject({ neededForOrders: '0', wallet: '900' });
  });

  it('is over with its time, and for good once a final block is past that', async () => {
    desk.book.mood = 'refuses';
    const { uid, validTo } = await buys(600);
    await desk.settle();
    chain.goTo(validTo + 20);
    await desk.settle();
    expect(await read(uid)).toMatchObject({ state: 'refused', mayStillTrade: false, settled: false });
    expect(await dollars()).toMatchObject({ neededForOrders: '0', orderApproval: 'high' });
    await final();
    expect(await read(uid)).toMatchObject({ state: 'refused', settled: true });
    expect(await outcomeOf(desk.app, WALLET, uid)).toMatchObject({ outcome: 'not_placed' });
  });
});

it('one that CoW took, was called back and then ruled out needs nothing either', async () => {
  const { uid } = await buys();
  await desk.settle();
  expect(await read(uid)).toMatchObject({ state: 'open', mayStillTrade: false });
  await desk.callBack(uid as Hex);
  await desk.settle();
  expect(await read(uid)).toMatchObject({ state: 'cancelled', mayStillTrade: true, settled: false });
  expect(await dollars()).toMatchObject({ neededForOrders: '100' });
  const { steps } = await desk.ruledOut(uid as Hex);
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
  expect(await dollars()).toMatchObject({ neededForOrders: '0' });
  expect(await chain.balance(WETH.address, WALLET)).toBe(eth(0));
});

// Catches: "cancelled" on the page of an order that traded, while its money had moved. The contract forgets a trade once the order is ruled out after it.
describe('one that traded, and was ruled out right after that', () => {
  const tradesAndIsRuledOut = async () => {
    const { uid } = await buys();
    await desk.settle();
    const { steps } = await desk.ruledOut(uid as Hex);
    const { order, owner } = desk.book.signed.get(uid as Hex)!;
    expect(chain.settleSigned(order, owner)).toBe(true);
    const block = (await chain.latest()).hash;
    chain.mine(1);
    for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    expect(await chain.filled(uid as Hex)).toEqual({ at: 'cancelled' });
    return { uid, block };
  };
  const shown = async (uid: string) => (await desk.view(WALLET)).orders.find((o) => o.uid === uid);

  it('traded, also before we counted its block', async () => {
    const { uid } = await tradesAndIsRuledOut();
    expect(await shown(uid)).toMatchObject({ state: 'filled', settled: false, mayStillTrade: false });
    expect(await dollars()).toMatchObject({ neededForOrders: '0' });
    await desk.settle();
    expect(await shown(uid)).toMatchObject({ state: 'filled', fill: { sold: '100' } });
  });

  it('is over, and nobody says that it didn’t trade, while a node keeps its block back', async () => {
    const { uid, block } = await tradesAndIsRuledOut();
    chain.leftOut.set(block, Infinity);
    expect(await shown(uid)).toMatchObject({
      state: 'cancelled',
      settled: false,
      mayStillTrade: false,
      note: expect.stringContaining('Whether it traded before you stopped it is still being looked up'),
    });
    chain.leftOut.delete(block);
    await desk.settle();
    expect(await shown(uid)).toMatchObject({ state: 'filled', fill: { sold: '100' } });
  });
});

// Catches: an order that somebody signed in another app, dead because we set the permission it lives on to what our own orders need.
describe('a permission that another app was given', () => {
  const others = (units: bigint) => desk.approve(USDC, WALLET, units, COW.vaultRelayer.address);
  const needed = async () => (await desk.approvals(WALLET)).steps;

  it('stays, and a new order is allowed on top of it', async () => {
    others(usdc(500));
    await desk.settle();
    expect(await dollars()).toMatchObject({ allowedForOrders: '500', neededForOrders: '0', orderApproval: 'shared' });
    expect(await needed()).toEqual([]);
    const { validTo } = await buys(600);
    expect(await allowed()).toBe(usdc(600));
    // It ends without a trade. What it leaves can't be told from the rest any more, so that stays too.
    chain.goTo(validTo + 20);
    await desk.settle();
    expect(await dollars()).toMatchObject({ allowedForOrders: '600', orderApproval: 'shared' });
    expect(await needed()).toEqual([]);
    // Whoever knows that nothing else needs it takes it down to what the page says, in one step.
    await buys(DAY, '50');
    await desk.settle();
    for (const step of desk.cuts(await desk.view(WALLET))) expect(chain.send(WALLET, step.to, step.data).ok).toBe(true);
    expect(await allowed()).toBe(usdc(50));
    expect(await dollars()).toMatchObject({ orderApproval: 'right' });
  });

  it('is told from what our own orders left, whichever way they ended', async () => {
    const [one, two] = [await buys(600, '100'), await buys(DAY, '200')];
    await buys(DAY, '400');
    chain.goTo(one.validTo + 20);
    await desk.settle();
    expect(await dollars()).toMatchObject({ allowedForOrders: '700', neededForOrders: '600', orderApproval: 'high' });
    for (const s of (await desk.ruledOut(two.uid as Hex)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    await desk.settle();
    expect(await dollars()).toMatchObject({ neededForOrders: '400', orderApproval: 'high' });
    expect(await needed()).toHaveLength(1);
    // The next one sets it right, as ever.
    await buys(DAY, '50');
    expect(await allowed()).toBe(usdc(450));
    // One cent beside it is somebody else's figure.
    others(usdc(750) + 10_000n);
    await desk.settle();
    expect(await dollars()).toMatchObject({ orderApproval: 'shared' });
  });

  // Catches: what our own orders left called another app's for a moment: one was ruled out, another ran out after it, and the first wasn't counted yet.
  it('also while the block in which one was ruled out isn’t counted yet', async () => {
    const [ruled, runs] = [await buys(DAY, '100'), await buys(600, '50')];
    await desk.settle();
    for (const s of (await desk.ruledOut(ruled.uid as Hex)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
    // The next one sets it to what is needed, and the one that was ruled out left nothing.
    await buys(DAY, '70');
    expect(await allowed()).toBe(usdc(120));
    chain.goTo(runs.validTo + 5);
    expect(await dollars()).toMatchObject({ allowedForOrders: '120', neededForOrders: '70', orderApproval: 'high' });
    // The next order goes by the same, and so does whoever takes away what nothing needs.
    expect((await needed()).map((s) => s.label)).toEqual([expect.stringContaining('to 70 USDC')]);
    await buys(DAY, '30');
    expect(await allowed()).toBe(usdc(100));
  });

  // Catches: a permission that is called another app's because we turned the order down for which it was given, and that grows with every new try.
  it('nor is what stays of an order that we turned down', async () => {
    const send = chain.send;
    for (const amount of ['100', '120']) {
      // The market moves between the permission and the order.
      chain.send = (...of) => {
        const sent = send(...of);
        desk.setPrice(1_000);
        return sent;
      };
      await expect(buys(DAY, amount)).rejects.toMatchObject({ code: 'onchain_desk.price_off_market' });
      chain.send = send;
      desk.setPrice(2_000);
      await desk.settle();
      expect(await dollars()).toMatchObject({ allowedForOrders: amount, neededForOrders: '0', orderApproval: 'high' });
    }
    expect(await needed()).toHaveLength(1);
    // Beside it nothing changes: a figure that isn't ours stays.
    others(usdc(500));
    await desk.settle();
    expect(await dollars()).toMatchObject({ orderApproval: 'shared' });
  });
});

// Catches: "it didn't trade" about an order whose money has left the wallet, because we had it down as called back or turned down and asked nobody any more.
describe('an order that trades after it was called back or turned down', () => {
  const NEVER = Infinity;
  const traded = async (how: 'called back' | 'turned down' | 'open', { times = 0 } = {}) => {
    if (how === 'turned down') desk.book.mood = 'refuses';
    const { uid } = await buys(600);
    await desk.settle();
    desk.book.mood = 'takes';
    if (how === 'called back') await desk.callBack(uid as Hex).then(() => desk.scan());
    const { order, owner } = desk.signed.get(uid as Hex)!;
    expect((await read(uid)).state).toBe(how === 'called back' ? 'cancelled' : how === 'turned down' ? 'refused' : 'open');
    expect(chain.settleSigned(order, owner)).toBe(true);
    const { hash } = await chain.latest();
    if (times > 0) chain.leftOut.set(hash, times);
    return uid;
  };
  it.each(['called back', 'turned down', 'open'] as const)('%s: it traded, before and after its time is over', async (how) => {
    const uid = await traded(how);
    const now = async () => (await desk.view(WALLET)).orders.find((o) => o.uid === uid);
    expect(await now()).toMatchObject({ state: 'filled', mayStillTrade: false, settled: false });
    // Its time is over, and the block of its trade isn't counted yet.
    chain.goTo(chain.time + 700);
    expect(await now()).toMatchObject({ state: 'filled', mayStillTrade: false, settled: false });
    await final();
    expect(await now()).toMatchObject({ state: 'filled', settled: true, fill: { sold: '100' } });
  });
  it.each(['called back', 'turned down', 'open'] as const)('%s: also when no node ever tells of it', async (how) => {
    const uid = await traded(how, { times: NEVER });
    chain.goTo(chain.time + 700);
    await final();
    expect(await read(uid)).toMatchObject({ state: 'filled', mayStillTrade: false, settled: false });
    expect(await dollars()).toMatchObject({ neededForOrders: '0' });
  });
  it.each(['called back', 'turned down', 'open'] as const)('%s: and its amounts are found once a node tells', async (how) => {
    const uid = await traded(how, { times: 12 });
    chain.goTo(chain.time + 700);
    for (let i = 0; i < 6; i += 1) await final();
    expect(await read(uid)).toMatchObject({ state: 'filled', settled: true, fill: { sold: '100' } });
  });
  // Catches: "it ran out" about an order that traded, because its time was held against the newest block and its trade looked for in the last one of our copy.
  it.each(['behind', 'replaced'] as const)('also when our copy and the newest block don’t belong together: %s', async (how) => {
    const { uid, validTo } = await buys(600);
    await desk.settle();
    chain.mine(8);
    await desk.scan();
    if (how === 'replaced') chain.rewind(chain.newest - 6n);
    const { order, owner } = desk.signed.get(uid as Hex)!;
    expect(chain.settleSigned(order, owner)).toBe(true);
    chain.goTo(validTo + 5);
    const { headers, block_ } = chain;
    // The node says which block is the newest, and nothing about the ones before it.
    if (how === 'behind') Object.assign(chain, { headers: async (all: readonly bigint[]) => all.map(() => null), block_: () => null });
    const [is] = (await desk.view(WALLET)).orders;
    expect(is).toMatchObject({ state: 'open', settled: false });
    expect(await dollars()).toMatchObject({ neededForOrders: '100' });
    Object.assign(chain, { headers, block_ });
    chain.mine(8);
    await desk.settle();
    expect(await read(uid)).toMatchObject({ state: 'filled', fill: { sold: '100' } });
  });
  // The other way round: one that didn't trade is over for good once a final block says so, and nobody is asked about it any more.
  it('and one that didn’t is over, and isn’t asked about for ever', async () => {
    const { uid } = await buys(600);
    await desk.settle();
    await desk.callBack(uid as Hex);
    await desk.scan();
    chain.goTo(chain.time + 700);
    expect((await desk.view(WALLET)).orders[0]).toMatchObject({ state: 'cancelled', mayStillTrade: false, settled: false });
    await final();
    for (let i = 0; i < 2; i += 1) await desk.scan();
    expect(await read(uid)).toMatchObject({ state: 'cancelled', mayStillTrade: false, settled: true });
    const [row] = await sql`SELECT untraded FROM signed_orders WHERE uid = ${uid}`;
    expect(row).toEqual({ untraded: true });
  });
  // Catches: an order that ran out and is still needed for, because the network had rested and the last block of our copy was old by the clock.
  it('and what ran out while the network rested is over with its first block', async () => {
    await buys(DAY);
    const { uid } = await buys(600);
    await desk.settle();
    await sql`UPDATE scan_cursor SET block_time = block_time - 3600`;
    chain.goTo(chain.time + 700);
    expect((await desk.view(WALLET)).orders.find((o) => o.uid === uid)).toMatchObject({ state: 'expired' });
    expect(await dollars()).toMatchObject({ neededForOrders: '100', orderApproval: 'high' });
  });
});

// Catches: an order that somebody has just paid for, and no list of orders at all, because the network was slow and we waited for it longer than the app waits
// for us. The same after a restart, when we don't remember which order account belongs to the wallet.
it('stays in the list while the network doesn’t answer, and also after a restart', async () => {
  await sql`
    INSERT INTO wallet_owners (wallet, person, signed_at) VALUES (${WALLET}, ${randomUUID()}, 1)
    ON CONFLICT (wallet) DO UPDATE SET account = NULL`;
  const { uid } = await buys();
  await desk.settle();
  await desk.view(WALLET);

  let [answers, asks] = [() => {}, 0];
  const nothing = new Promise<void>((resolve) => (answers = resolve));
  Object.defineProperty(chain, 'silence', { configurable: true, get: () => ((asks += 1), nothing) });
  desk = new MemoryDesk(chain, sql);
  const hurried = { ...desk.app, settings: { ...desk.app.settings, answersWithinMs: 100 } };
  for (let i = 0; i < 3; i++)
    // What only the network knows isn't said, and is no zero.
    expect(await readWallet(hurried, WALLET)).toMatchObject({ late: true, balances: [], orders: [{ uid, state: 'open' }] });
  expect(await readOrder(hurried, uid)).toMatchObject({ uid, state: 'open' });
  // A slow network isn't asked for everything again on top of what it hasn't answered: once for all of it, and each time whether there is a newer block.
  expect(asks).toBe(5);
  Object.defineProperty(chain, 'silence', { value: null });
  answers();
  expect(await desk.view(WALLET)).toMatchObject({ late: false, orders: [{ uid }] });
});
