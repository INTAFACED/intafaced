import { afterAll, beforeAll, beforeEach, expect, inject, it } from 'vitest';
import { maxUint256, type Address, type Hex } from 'viem';
import { timeTrades } from '../../src/chain/scanner.js';
import { startCalls } from '../../src/cow/plan.js';
import { tradesOf } from '../../src/domain/trades.js';
import type { Sql } from '../../src/store/db.js';
import { eth, foreign, MemoryDesk, migrated, PERSON, USDC, usdc, WETH } from './desk.js';
import { accountOf, MemoryChain, uidOnChain } from './memory-chain.js';

/** What a wallet's orders traded, and when. Whoever reads what they did reads it from here. */
const WALLET = PERSON.address.toLowerCase() as Address;
const STRANGER: Address = '0x00000000000000000000000000000000000a11ce';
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
  chain.give(WETH, WALLET, eth(5));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await desk.settle();
});

/** Signed, taken by CoW, and filled. The second in which it traded. */
async function traded(): Promise<{ uid: Hex; at: number }> {
  const { uid } = await desk.sign({ sell: USDC, buy: WETH, amount: '100', atLeast: '0.049', seconds: 86_400 });
  await desk.settle();
  const { order, owner } = desk.book.signed.get(uid as Hex)!;
  expect(chain.settleSigned(order, owner)).toBe(true);
  return { uid: uid as Hex, at: Number((await chain.latest()).time) };
}
const uids = async (wallet: Address) => (await tradesOf(desk.app, wallet)).trades.map((one) => one.uid);

// Catches: a trade that nobody can put into a list of what happened, because nothing says when it was.
it('says when each trade was, and never tells it to another wallet', async () => {
  const { uid, at } = await traded();
  await desk.settle();
  expect(await tradesOf(desk.app, WALLET)).toMatchObject({
    more: false,
    trades: [{ uid, sellToken: USDC.address, buyToken: WETH.address, sold: '100', bought: '0.049', at, settled: false }],
  });
  expect(await uids(STRANGER)).toEqual([]);
  for (let i = 0; i < 90; i++) chain.goTo(chain.time + 12);
  await desk.settle();
  expect((await tradesOf(desk.app, WALLET)).trades).toMatchObject([{ uid, at, settled: true }]);
});

// Catches: a trade from before the service wrote down its time, which then stands in no list for ever, or at an hour that is made up.
it('looks up the time of a trade that has none, once its block is final, and until then says that it has none', async () => {
  const { uid, at } = await traded();
  await desk.settle();
  await sql`UPDATE fills SET block_time = NULL`;
  await timeTrades(desk.app);
  expect((await tradesOf(desk.app, WALLET)).trades).toMatchObject([{ uid, at: null }]);
  for (let i = 0; i < 90; i++) chain.goTo(chain.time + 12);
  await desk.settle();
  await timeTrades(desk.app);
  expect((await tradesOf(desk.app, WALLET)).trades).toMatchObject([{ uid, at }]);
});

// Catches: the sale of a stop left out because it leaves from the order account, or one of another app told as the person's own, which may pay anybody.
it('has what an order in the order account traded, and nothing that another app traded there', async () => {
  const from = chain.newest;
  const { steps } = await desk.stop({ wallet: WALLET, sellAmount: '1', trigger: '1800', slippageBps: 300, validForSeconds: 86_400 });
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  const created = (await chain.events(from + 1n, chain.newest)).find((e) => e.kind === 'created');
  if (created?.kind !== 'created') throw new Error('no order');
  await desk.settle();
  desk.setPrice(1_790);
  const account = accountOf(WALLET);
  const uidOf = async (params: typeof created.params) => {
    const asked = await chain.ask(account, params);
    if (asked.at !== 'order') throw new Error(asked.reason);
    return uidOnChain(asked.order, account);
  };
  const uid = await uidOf(created.params);
  const schedule = (await desk.view(WALLET)).plans[0]!.schedule as Hex;
  expect(chain.settle(uid, account, created.params, schedule)).toBe(true);
  await desk.settle();
  expect(await uids(WALLET)).toEqual([uid]);

  const theirs = foreign('in pieces', { wallet: WALLET, stranger: STRANGER }, chain.time, 7n);
  chain.give(WETH, account, eth(1));
  const agrees = startCalls({ params: theirs, epoch: 0n, wallet: WALLET, account, sellToken: WETH.address, allow: maxUint256 });
  expect(desk.asAccount(WALLET, agrees).ok).toBe(true);
  await desk.settle();
  const other = await uidOf(theirs);
  expect(chain.settle(other, account, theirs, null)).toBe(true);
  await desk.settle();
  expect((await sql`SELECT uid FROM fills WHERE uid = ${other}`).length).toBe(1);
  expect(await uids(WALLET)).toEqual([uid]);
  expect(await uids(STRANGER)).toEqual([]);
});
