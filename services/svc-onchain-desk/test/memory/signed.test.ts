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
