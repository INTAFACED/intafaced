import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { scheduleId, type PlanParams } from '../../src/cow/plan.js';
import { transact, type Sql } from '../../src/store/db.js';
import { eth, MemoryDesk, migrated, WETH } from './desk.js';
import { accountOf, MemoryChain, uidOnChain } from './memory-chain.js';

/**
 * Behind one address there are often several nodes, and each question goes to one of them by chance. One stands still, one is some blocks
 * behind, one is on blocks that were replaced. Together they can make something that is on the chain look missing, and the other way round.
 */
const WALLET: Address = '0x00000000000000000000000000000000000a11ce';
const ACCOUNT = accountOf(WALLET);
let sql: Sql;
let chain: MemoryChain;
let desk: MemoryDesk;
beforeAll(async () => {
  sql = await migrated(inject('postgres'));
});
afterAll(() => sql?.end());

async function fresh(): Promise<void> {
  chain = new MemoryChain(BigInt(Math.floor(Date.now() / 1000)));
  desk = new MemoryDesk(chain, sql);
  chain.give(WETH, WALLET, eth(5));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await desk.settle();
}
const plan = async (id: Hex) => (await desk.view(WALLET)).plans.find((p) => p.id === id);
/** A stop, drafted while one node answers, and sent. Nobody has looked since. */
async function placed(): Promise<{ id: Hex; params: PlanParams; schedule: Hex }> {
  const nodes = chain.nodes;
  chain.nodes = [];
  const from = (await chain.latest()).number;
  const { steps, planId: id } = await desk.stop({
    wallet: WALLET,
    sellAmount: '1',
    trigger: '1800',
    slippageBps: 300,
    validForSeconds: 86_400,
  });
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
  const created = (await chain.events(from + 1n, (await chain.latest()).number)).find((e) => e.kind === 'created');
  if (created?.kind !== 'created') throw new Error('no order');
  chain.nodes = nodes;
  return {
    id,
    params: created.params,
    schedule: scheduleId({ funder: WALLET, handler: created.params.handler, account: ACCOUNT, salt: created.params.salt }),
  };
}
async function sell({ params, schedule }: { params: PlanParams; schedule: Hex }): Promise<Hex> {
  desk.setPrice(1_790);
  const asked = await chain.ask(ACCOUNT, params);
  if (asked.at !== 'order') throw new Error(asked.reason);
  const uid = uidOnChain(asked.order, ACCOUNT);
  expect(chain.settle(uid, ACCOUNT, params, schedule)).toBe(true);
  return uid;
}
/** So many blocks as Ethereum makes them, with or without us looking at each. */
async function blocks(count: number, look: boolean): Promise<void> {
  for (let i = 0; i < count; i++) {
    chain.goTo(chain.time + 12);
    if (look) await desk.scan();
  }
}
/** Goes on until our copy is as long as the chain. */
async function caughtUp(): Promise<void> {
  for (let i = 0; i < 400; i++) {
    await desk.scan();
    const [row] = await transact(sql, (tx) => tx<{ n: bigint }[]>`SELECT block_number AS n FROM scan_cursor`);
    if (row!.n >= chain.newest - 1n) return;
  }
  throw new Error('it never caught up');
}

describe.each([
  ['fine', 'still'],
  ['fine', 'behind'],
  ['fine', 'branch'],
  ['fine', 'still', 'behind', 'branch'],
] as const)('nodes: %s %s %s %s', (...nodes) => {
  it.each([true, false])('an order and its sale are seen, however the answers fall. We look at every block: %s', async (look) => {
    for (let round = 0; round < 12; round++) {
      await fresh();
      // The blocks that one of them will stay on.
      const at = chain.newest;
      chain.mine(4);
      chain.rewind(at);
      chain.mine(6);
      await desk.settle();
      chain.nodes = nodes.filter(Boolean);
      chain.standStill();
      const stop = await placed();
      await blocks(80, look);
      await caughtUp();
      chain.nodes = [];
      expect(await plan(stop.id), 'an order that nobody saw').toMatchObject({ state: 'active' });

      chain.nodes = nodes.filter(Boolean);
      chain.standStill();
      await sell(stop);
      const trade = chain.newest;
      for (let i = 0; i < 12; i++) {
        await blocks(10, look);
        await caughtUp();
        const now = await plan(stop.id).catch(() => undefined);
        // Never for good before it is, whoever answers.
        if (now?.state === 'finished') expect(chain.finalNumber).toBeGreaterThanOrEqual(trade);
        if (now && now.state !== 'finished') expect(now.canStop).toBe(true);
      }
      chain.nodes = [];
      await blocks(6, true);
      expect(await plan(stop.id), 'a sale that nobody saw').toMatchObject({
        state: 'finished',
        canStop: false,
        parts: [{ fill: { sold: '1', settled: true } }],
      });
    }
  });
});

it('a sale on blocks that were replaced is never said for good, and the stop goes on and can be stopped', async () => {
  await fresh();
  const stop = await placed();
  await desk.settle();
  const block = chain.newest;
  await sell(stop);
  chain.mine(4);
  // Our node is on those blocks for a while.
  await desk.scan();
  expect(await plan(stop.id)).toMatchObject({ state: 'settling', canStop: true, parts: [{ state: 'filled', fill: { settled: false } }] });
  chain.rewind(block);
  chain.mine(12);
  desk.setPrice(1_790);
  chain.nodes = ['fine', 'branch'];
  let sometimes = 0;
  for (let i = 0; i < 100; i++) {
    await blocks(1, true);
    const now = await plan(stop.id).catch(() => undefined);
    if (now === undefined) continue;
    expect(now.state).not.toBe('finished');
    expect(now.canStop).toBe(true);
    if (now.state === 'active') sometimes++;
  }
  expect(sometimes).toBeGreaterThan(50);
  chain.nodes = [];
  await blocks(3, true);
  expect(await plan(stop.id)).toMatchObject({ state: 'active', partsFilled: 0 });
});

it('a node that calls its newest block final makes no sale final', async () => {
  await fresh();
  const stop = await placed();
  await desk.settle();
  await sell(stop);
  chain.finality = 'newest';
  await blocks(100, true);
  expect(await plan(stop.id)).toMatchObject({ state: 'settling', canStop: true });
  chain.finality = 'fine';
  await blocks(10, true);
  expect(await plan(stop.id)).toMatchObject({ state: 'finished', canStop: false });
});

it('after a day away the page says how far it has read, one question for each block', async () => {
  await fresh();
  const stop = await placed();
  await blocks(7_200, false);
  const before = (await desk.view(WALLET)).asOf;
  expect(await desk.view(WALLET)).toMatchObject({ late: true, plans: [] });
  let headers = 0;
  let logs = 0;
  const { headers: h, eventsIn } = chain;
  chain.headers = async (numbers) => {
    headers += numbers.length;
    return h(numbers);
  };
  chain.eventsIn = async (block) => {
    logs++;
    return eventsIn(block);
  };
  // The order is among the first blocks. While the rest is read, the page has it and says how far we are.
  let reading = true;
  const scan = desk.scan().finally(() => (reading = false));
  const halfway = [];
  while (reading) halfway.push(await desk.view(WALLET));
  await scan;
  const some = halfway.filter((v) => v.late && v.asOf > before);
  expect(some.length).toBeGreaterThan(1);
  for (const v of some) expect(v).toMatchObject({ plans: [{ id: stop.id }] });
  expect(some[0]!.asOf).toBeLessThan(chain.time - 3_600);
  await caughtUp();
  expect(await desk.view(WALLET)).toMatchObject({ late: false, plans: [{ id: stop.id, state: 'active' }] });
  expect(headers).toBeLessThan(7_300);
  expect(logs).toBeLessThan(100);
}, 300_000);
