import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { COW } from '../../src/chain/network.js';
import { readOrder } from '../../src/domain/orders.js';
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
