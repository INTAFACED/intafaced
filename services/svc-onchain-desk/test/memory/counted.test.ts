import { hexOf } from '@intafaced/feature-kit';
import { afterAll, beforeAll, beforeEach, expect, inject, it } from 'vitest';
import type { Address } from 'viem';
import { readWallet } from '../../src/domain/plans.js';
import { placeOnce } from '../../src/domain/place.js';
import { scanOnce } from '../../src/chain/scanner.js';
import type { Sql } from '../../src/store/db.js';
import { MemoryDesk, migrated, PERSON, USDC, usdc, WETH } from './desk.js';
import { MemoryChain } from './memory-chain.js';

/** Up to where an answer goes, and at which moment. A page goes by both before it lets anybody place the next order. */
const WALLET = PERSON.address.toLowerCase() as Address;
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

const weekly = async (sellPerPart = '100') => {
  const terms = { wallet: WALLET, sellPerPart, parts: 2, everySeconds: 7_200, openForSeconds: 3_600, toleranceBps: 100 };
  const { steps, planId } = await desk.repeat({ ...terms, firstAt: Number(chain.time) + 1_200, leastPerPart: null });
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  return planId;
};
/** The newest block, and whether the answer goes up to that very one. */
async function upTo() {
  const [view, head] = [await desk.view(WALLET), await chain.latest()];
  return { view, all: view.countedTo === Number(head.number) && view.countedHash === head.hash };
}

// Catches: a page that waits for a block of somebody else's before it lets anybody order, on a network where the next one comes late or never.
it('goes up to the newest block when nothing of this wallet is in the last ones', async () => {
  const id = await weekly();
  chain.mine(5);
  for (let i = 0; i < 3; i++) await desk.scan();
  const { view, all } = await upTo();
  expect(all).toBe(true);
  expect(view.plans).toMatchObject([{ id, state: 'active' }]);
  // The same without any order, and without another look of ours.
  chain.mine(1);
  expect((await upTo()).all).toBe(true);
});

// Catches: a second one of the same order, because a block with the first one in it was called counted.
it('but never to a block with something of this wallet in it that is not in the answer', async () => {
  const id = await weekly();
  // It stands in the newest block. We read that one, and count it once another one is on top of it.
  for (let i = 0; i < 3; i++) {
    const { view, all } = await upTo();
    expect(all).toBe(false);
    expect(view.plans).toEqual([]);
    await desk.scan();
  }
  chain.mine(1);
  await desk.scan();
  await desk.scan();
  const { view, all } = await upTo();
  expect(all).toBe(true);
  expect(view.plans.map((p) => p.id)).toEqual([id]);
});

// Catches: a number that stands for two blocks, one with the order and one without it.
it('names the block itself, so that one which took its place is another one', async () => {
  chain.mine(1);
  await desk.scan();
  const before = await desk.view(WALLET);
  chain.rewind(BigInt(before.countedTo - 1), true);
  const id = await weekly();
  const now = await desk.view(WALLET);
  // The network has as many blocks as before or more, and one of them holds an order.
  expect(Number((await chain.latest()).number)).toBeGreaterThanOrEqual(before.countedTo);
  expect(chain.block_(BigInt(before.countedTo))?.hash).not.toBe(before.countedHash);
  expect(now.plans).toEqual([]);
  expect(now.countedHash).not.toBe((await chain.latest()).hash);
  await desk.settle();
  expect((await upTo()).view.plans.map((p) => p.id)).toEqual([id]);
});

// Catches: "Allow it again" that isn't there, because a swap whose time was over stood in the list as open and in the sum no more.
it('has one moment for the list and for what it needs', async () => {
  const sign = (amount: string, seconds: number) =>
    desk.sign({ sell: USDC, buy: WETH, amount, atLeast: String((Number(amount) / 2_000) * 0.98), seconds });
  const [waits, swap] = [await sign('100', 86_400), await sign('50', 600)];
  await desk.settle();
  for (const s of (await desk.approvals(WALLET, 'nothing')).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
  const states = async () => {
    const view = await desk.view(WALLET);
    const of = (uid: string) => view.orders.find((o) => o.uid === uid);
    expect(view.balances[0]).toMatchObject({ allowedForOrders: '0', neededForOrders: '100', orderApproval: 'low' });
    expect(of(waits.uid)).toMatchObject({ state: 'open' });
    expect(of(swap.uid)).toMatchObject({ state: 'expired', mayStillTrade: false, settled: false });
    // What the page would send for "Allow $100" passes its own check.
    expect(desk.raises(view)).toHaveLength(1);
  };
  // The newest block is past its time, and the one that we have counted isn't yet. Nor has anybody written down that it is over.
  chain.goTo(swap.validTo + 5);
  await scanOnce(desk.app, 0n);
  await states();
  await placeOnce(desk.app);
  await states();
  chain.mine(1);
  await scanOnce(desk.app, 0n);
  await states();
  await placeOnce(desk.app);
  await states();
});

// Catches: a trade in the newest block that the answer doesn't have while it says that it goes up to there.
it('nor to a block in which an order that they signed has traded or was ended', async () => {
  const swap = async () => {
    await desk.settle();
    return desk.sign({ sell: USDC, buy: WETH, amount: '50', atLeast: '0.0245', seconds: 600 });
  };
  const [traded, ended] = [await swap(), await swap()];
  await desk.settle();
  const { order, owner } = desk.book.signed.get(hexOf(traded.uid))!;
  expect(chain.settleSigned(order, owner)).toBe(true);
  expect((await upTo()).all).toBe(false);
  await desk.settle();
  expect((await upTo()).all).toBe(true);
  for (const s of (await desk.ruledOut(hexOf(ended.uid))).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  expect((await upTo()).all).toBe(false);
  await desk.settle();
  const { view, all } = await upTo();
  expect(all).toBe(true);
  expect(view.orders.map((o) => o.state).sort()).toEqual(['cancelled', 'filled']);
});

// Catches: "it ran out" about an order that traded in its last seconds, in a block that isn't counted yet or that a node left something out of.
it('says that an order ran out only when it didn’t trade', async () => {
  const swap = await desk.sign({ sell: USDC, buy: WETH, amount: '50', atLeast: '0.0245', seconds: 600 });
  await desk.settle();
  const { order, owner } = desk.book.signed.get(hexOf(swap.uid))!;
  expect(chain.settleSigned(order, owner)).toBe(true);
  chain.goTo(swap.validTo + 5);
  const state = async () => (await desk.view(WALLET)).orders[0]?.state;
  expect(await state()).toBe('filled');
  // While the contract can't be asked, nobody says how it ended.
  const { filled } = chain;
  chain.filled = async () => {
    throw new Error('no answer');
  };
  expect(await state()).toBe('open');
  chain.filled = filled;
  await desk.settle();
  expect(await state()).toBe('filled');
});

// Catches: "it can't repeat like that" to somebody who took every permission away and orders anew, although the earlier one only has to be stopped first.
it('says that the earlier one has to be stopped, and takes the new one after that', async () => {
  const id = await weekly();
  await desk.settle();
  for (const s of (await desk.approvals(WALLET, 'nothing')).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
  await expect(weekly('50')).rejects.toMatchObject({ code: 'onchain_desk.stop_earlier_first' });
  for (const s of (await desk.end(WALLET, id)).steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  await desk.settle();
  await weekly('50');
  await desk.settle();
  expect((await desk.view(WALLET)).plans.map((p) => p.state).sort()).toEqual(['active', 'stopped']);
});

// Catches: the same weekly buy a second time, because a node left the first one out for longer than we asked, and its block was called empty.
it('not past a block that nobody can show completely, and no new order is made meanwhile', async () => {
  await desk.scan();
  const id = await weekly();
  const { hash, number } = await chain.latest();
  chain.leftOut.set(hash, Infinity);
  chain.mine(8);
  for (let i = 0; i < 4; i++) await desk.scan();
  const { view, all } = await upTo();
  expect(all).toBe(false);
  expect(view.countedTo).toBe(Number(number) - 1);
  expect(view.countedHash).toBe(chain.block_(number - 1n)?.hash);
  await expect(weekly()).rejects.toMatchObject({ code: 'onchain_desk.still_counting' });
  // Stopping, lowering and bringing back wait for nobody.
  await expect(desk.approvals(WALLET)).resolves.toBeDefined();
  // As soon as a node has it, it is there, and everything goes on.
  chain.leftOut.delete(hash);
  await sql`UPDATE doubtful_blocks SET next_ask_at = now()`;
  await desk.scan();
  const then = await upTo();
  expect(then.all).toBe(true);
  expect(then.view.plans.map((p) => p.id)).toEqual([id]);
  expect(await weekly('50')).toBeDefined();
});

// Catches: everybody waiting for a block that only looks as if it held something of ours.
it('a block that is shown completely and holds nothing holds nobody up', async () => {
  const { block_, latest, headers } = chain;
  const maybe = <T extends { mayHold: boolean } | null>(b: T): T => (b ? { ...b, mayHold: true } : b);
  Object.assign(chain, {
    latest: async () => maybe(await latest()),
    block_: (which: bigint) => maybe(block_(which)),
    headers: async (n: readonly bigint[]) => (await headers(n)).map(maybe),
  });
  chain.mine(6);
  await desk.scan();
  expect((await upTo()).all).toBe(true);
  expect(await sql`SELECT 1 FROM doubtful_blocks`).toHaveLength(0);
});

// Catches: a second one of the same order, because the network took blocks back while the answer was made: it named a block after the order, and left it out.
it('names no block of a line that was given up while the answer was made', async () => {
  const [{ at } = { at: 0n }] = await sql<{ at: bigint }[]>`SELECT block_number AS at FROM scan_cursor`;
  await weekly();
  chain.mine(3);
  const { accountOf, headers } = chain;
  Object.assign(chain, {
    // How far we are has been looked up, and right after that the order is counted.
    accountOf: async (wallet: Address) => {
      Object.assign(chain, { accountOf });
      await desk.scan();
      Object.assign(chain, {
        // The blocks up to the newest one are read, and then the network has others from there on.
        headers: async (numbers: readonly bigint[]) => {
          Object.assign(chain, { headers });
          const read = await headers(numbers);
          chain.rewind(at, true);
          chain.mine(9);
          await desk.scan();
          return read;
        },
      });
      return accountOf(wallet);
    },
  });
  const said = await readWallet(desk.app, WALLET);
  expect(said.plans).toEqual([]);
  expect(said.countedTo).toBe(Number(at));
  expect(chain.accountOf === accountOf && chain.headers === headers).toBe(true);
});
