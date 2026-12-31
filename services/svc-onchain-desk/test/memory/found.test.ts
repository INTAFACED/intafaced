import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { maxUint256, type Address, type Hex } from 'viem';
import { COW } from '../../src/chain/network.js';
import { fundingCall, planId, removeManyCall, scheduleId, startCalls, type PlanParams } from '../../src/cow/plan.js';
import { transact, type Sql } from '../../src/store/db.js';
import { answer, eth, FOREIGN, foreign, invalidate, MemoryDesk, migrated, USDC, usdc, WETH } from './desk.js';
import { accountOf, MemoryChain, uidOnChain } from './memory-chain.js';

/** Orders and trades as other apps, strangers and a changing chain can make them. */
const WALLET: Address = '0x00000000000000000000000000000000000a11ce';
const STRANGER: Address = '0x0000000000000000000000000000000000000bad';
const ACCOUNT = accountOf(WALLET);
const START = BigInt(Math.floor(Date.now() / 1000));

let sql: Sql;
let chain: MemoryChain;
let desk: MemoryDesk;
beforeAll(async () => {
  sql = await migrated(inject('postgres'));
});
afterAll(() => sql?.end());
beforeEach(async () => {
  chain = new MemoryChain(START);
  desk = new MemoryDesk(chain, sql);
  chain.give(WETH, WALLET, eth(20));
  chain.give(USDC, WALLET, usdc(5_000));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
});

const send = (steps: readonly { to: string; data: string }[]) => {
  for (const s of steps) expect(chain.send(WALLET, s.to, s.data).ok).toBe(true);
};
/** Places a stop and says what it is on the chain. */
async function stop(trigger = '1800', sellAmount = '1'): Promise<{ id: Hex; params: PlanParams; schedule: Hex }> {
  await desk.settle();
  const from = (await chain.latest()).number;
  const { steps, planId: id } = await desk.stop({ wallet: WALLET, sellAmount, trigger, slippageBps: 300, validForSeconds: 86_400 });
  send(steps);
  const created = (await chain.events(from + 1n, (await chain.latest()).number)).find((e) => e.kind === 'created');
  if (created?.kind !== 'created') throw new Error('no order');
  await desk.settle();
  return {
    id,
    params: created.params,
    schedule: scheduleId({ funder: WALLET, handler: created.params.handler, account: ACCOUNT, salt: created.params.salt }),
  };
}
async function uidNow(params: PlanParams): Promise<Hex> {
  const asked = await chain.ask(ACCOUNT, params);
  if (asked.at !== 'order') throw new Error(asked.reason);
  return uidOnChain(asked.order, ACCOUNT);
}
const plan = async (id: Hex) => (await desk.view(WALLET)).plans.find((p) => p.id === id)!;
const agree = async (params: PlanParams, sellToken = WETH.address) => {
  expect(desk.asAccount(WALLET, startCalls({ params, epoch: 0n, wallet: WALLET, account: ACCOUNT, sellToken, allow: maxUint256 })).ok).toBe(
    true,
  );
  await desk.settle();
};

describe('1 and 5: an order that this desk could not have made', () => {
  it('that sells in pieces is never called finished, and its money is never offered', async () => {
    const params = foreign('in pieces', { wallet: WALLET, stranger: STRANGER }, chain.time, 1n);
    await agree(params);
    desk.approve(WETH, WALLET, eth(1));
    desk.setPrice(1_790);
    const uid = await uidNow(params);
    expect(
      chain.settle(
        uid,
        ACCOUNT,
        params,
        scheduleId({ funder: WALLET, handler: params.handler, account: ACCOUNT, salt: params.salt }),
        eth(0.2),
      ),
    ).toBe(true);
    await desk.settle();
    const view = await desk.view(WALLET);
    expect(view.plans).toEqual([]);
    expect(view.elsewhere).toMatchObject([{ id: planId(params) }]);
    expect(view.balances[1]).toMatchObject({ account: '0.8', home: 'other_app' });
    expect(await answer(desk.home(WALLET))).toBe('onchain_desk.other_app');

    // Both pieces are told, not only the first.
    expect(chain.settle(uid, ACCOUNT, params, null, eth(0.3))).toBe(true);
    await desk.settle();
    const sold = (await desk.view(WALLET)).notes.filter((n) => n.includes('were sold from your order account'));
    expect(sold.map((n) => n.split(' ')[0]).sort()).toEqual(['0.2', '0.3']);

    send((await desk.end(WALLET, planId(params))).steps);
    expect(chain.settle(uid, ACCOUNT, params, null, eth(0.1))).toBe(false);
    await desk.settle();
    expect((await desk.view(WALLET)).elsewhere).toEqual([]);
    send((await desk.home(WALLET)).steps);
    expect(await chain.balance(WETH.address, WALLET)).toBe(eth(19.5));
  });

  it.each(FOREIGN)('%s: is shown, counts its money as in use, and can be ended here', async (kind) => {
    const params = foreign(kind, { wallet: WALLET, stranger: STRANGER }, chain.time, 7n);
    await agree(params, kind === 'many parts' || kind === 'absurd tolerance' ? USDC.address : WETH.address);
    chain.give(USDC, ACCOUNT, usdc(5));
    await desk.settle();
    const view = await desk.view(WALLET);
    expect(view.plans).toEqual([]);
    expect(view.elsewhere).toMatchObject([{ id: planId(params), transaction: expect.any(String) }]);
    expect(view.balances[0]!.home).toBe('other_app');
    expect(await answer(desk.home(WALLET))).toBe('onchain_desk.other_app');
    // The relay leaves it alone: whoever made it looks after it.
    desk.setPrice(1_500);
    await desk.pass(600);
    expect(desk.book.ever.size).toBe(0);

    send((await desk.end(WALLET, planId(params))).steps);
    expect(await chain.planAgreed(ACCOUNT, planId(params))).toBe(false);
    expect(
      (await chain.schedule(scheduleId({ funder: WALLET, handler: params.handler, account: ACCOUNT, salt: params.salt }))).wallet,
    ).toBeNull();
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({ elsewhere: [], balances: [{ home: 'free' }, {}] });
    send((await desk.home(WALLET)).steps);
    expect(await chain.balance(USDC.address, WALLET)).toBe(usdc(5_005));
  });

  it('many orders agreed to with one number are shown and ended as one', async () => {
    const root: Hex = `0x${'ab'.repeat(32)}`;
    chain.agreeToMany(ACCOUNT, root);
    chain.give(USDC, ACCOUNT, usdc(5));
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({
      elsewhere: [{ id: root, handler: null, transaction: null }],
      balances: [{ home: 'other_app' }, {}],
    });
    const { steps } = await desk.end(WALLET, root);
    expect(steps).toHaveLength(1);
    expect(steps[0]!.data).toContain(removeManyCall.callData.slice(2));
    send(steps);
    await desk.settle();
    expect(await desk.view(WALLET)).toMatchObject({ elsewhere: [], balances: [{ home: 'free' }, {}] });
  });

  it('that was switched off by hand is not started by a new order of ours', async () => {
    await agree(foreign('in pieces', { wallet: WALLET, stranger: STRANGER }, chain.time, 1n));
    send((await desk.view(WALLET)).withoutUs.end.slice(1));
    desk.asAccount(WALLET, [
      { target: WETH.address, callData: `0x095ea7b3${COW.vaultRelayer.address.slice(2).toLowerCase().padStart(64, '0')}${'0'.repeat(64)}` },
    ]);
    await desk.settle();
    expect(await answer(desk.stop({ wallet: WALLET, sellAmount: '1', trigger: '1800', slippageBps: 300, validForSeconds: 86_400 }))).toBe(
      'onchain_desk.stop_earlier_first',
    );
  });
});

describe('2: an order that its owner cancelled on the chain', () => {
  it.each([true, false])(
    'a stop, offered before: %s. It never traded, is not offered again, and is said to be cancelled',
    async (offered) => {
      const { id, params, schedule } = await stop();
      const at = chain.time;
      desk.setPrice(1_790);
      const uid = await uidNow(params);
      if (offered) await desk.pass(40);
      expect(desk.book.ever.has(uid)).toBe(offered);
      const block = (await chain.latest()).number;
      expect(desk.asAccount(WALLET, [invalidate(uid)]).ok).toBe(true);
      await desk.settle();
      desk.book.held.clear();
      await desk.pass(600);
      expect(desk.book.held.size).toBe(0);
      expect(await plan(id)).toMatchObject({
        state: 'stopped',
        partsFilled: 0,
        canStop: true,
        parts: [{ state: 'cancelled', fill: null }],
      });
      expect((await plan(id)).note).toContain('You cancelled it on the chain');
      expect(await chain.balance(WETH.address, WALLET)).toBe(eth(20));
      // Nothing is needed for it any more, and it can be ended for good.
      expect((await desk.view(WALLET)).balances[1]).toMatchObject({ neededForPlans: '0', planApproval: 'high' });

      // The chain takes the cancellation back: then the stop protects again.
      chain.rewind(block);
      desk.setPrice(1_790);
      await desk.pass(130);
      expect(desk.book.held.has(uid)).toBe(true);
      // It counts once the new blocks are as many as the old ones.
      await desk.settle();
      expect(await plan(id)).toMatchObject({ state: 'active' });

      expect(desk.asAccount(WALLET, [invalidate(uid)]).ok).toBe(true);
      await desk.settle();
      send((await desk.end(WALLET, id)).steps);
      await desk.settle();
      expect(await plan(id)).toMatchObject({
        state: 'stopped',
        canStop: false,
        settled: false,
        note: expect.stringContaining('not in a final block yet'),
      });
      expect((await chain.schedule(schedule)).wallet).toBeNull();
      expect(chain.time).toBeGreaterThan(at);
    },
  );

  it('one part of a repeated order: the others go on, and none is counted as traded', async () => {
    const from = (await chain.latest()).number;
    const { steps, planId: id } = await desk.repeat({
      wallet: WALLET,
      sellPerPart: '100',
      parts: 3,
      everySeconds: 900,
      openForSeconds: 900,
      toleranceBps: 300,
      firstAt: chain.time + 60,
      leastPerPart: null,
    });
    send(steps);
    const created = (await chain.events(from + 1n, (await chain.latest()).number)).find((e) => e.kind === 'created');
    if (created?.kind !== 'created') throw new Error('no order');
    await desk.pass(130);
    const uid = await uidNow(created.params);
    expect(desk.asAccount(WALLET, [invalidate(uid)]).ok).toBe(true);
    await desk.settle();
    expect(await plan(id)).toMatchObject({
      state: 'active',
      partsFilled: 0,
      parts: [{ state: 'cancelled' }, { state: 'upcoming' }, { state: 'upcoming' }],
    });
    expect((await desk.view(WALLET)).balances[0]).toMatchObject({ neededForPlans: '200' });
    await desk.pass(900);
    const next = await uidNow(created.params);
    expect(next).not.toBe(uid);
    expect(desk.book.held.has(next)).toBe(true);
  });
});

it('2: an order that traded and was cancelled afterwards has traded, whatever the contract says by then', async () => {
  const { id, params, schedule } = await stop();
  desk.setPrice(1_790);
  const uid = await uidNow(params);
  expect(chain.settle(uid, ACCOUNT, params, schedule)).toBe(true);
  expect(desk.asAccount(WALLET, [invalidate(uid)]).ok).toBe(true);
  expect(await chain.filled(uid)).toEqual({ at: 'cancelled' });
  await desk.settle();
  expect(await plan(id)).toMatchObject({
    state: 'settling',
    partsFilled: 1,
    parts: [{ state: 'filled', fill: { sold: '1', settled: false } }],
  });
});

describe('3: the final block', () => {
  /** So many stops that have sold, with the price still below their trigger. */
  async function sold(count: number) {
    const stops = [];
    for (let i = 0; i < count; i++) stops.push(await stop('1800', '0.5'));
    desk.setPrice(1_790);
    const uids: Hex[] = [];
    for (const { params, schedule } of stops) {
      const uid = await uidNow(params);
      expect(chain.settle(uid, ACCOUNT, params, schedule)).toBe(true);
      uids.push(uid);
    }
    return uids;
  }

  it('that never comes holds up no stop, and is asked for once', async () => {
    const late = await stop('1700', '0.5');
    await sold(10);
    await desk.settle();
    chain.finality = 'hangs';
    chain.finalAsked = 0;
    await desk.pass(20);
    expect(chain.finalAsked).toBeLessThanOrEqual(2);
    desk.setPrice(1_690);
    await desk.pass(20);
    expect(desk.book.held.has(await uidNow(late.params))).toBe(true);
    await desk.pass(300);
    expect(chain.finalAsked).toBeLessThanOrEqual(2);
  });

  it('that fails is asked for once in a round, and is no failure of any stop', async () => {
    await sold(10);
    const warned: unknown[] = [];
    Object.assign(desk.app.log, { warn: (data: unknown) => warned.push(data) });
    chain.finality = 'fails';
    chain.finalAsked = 0;
    await desk.pass(600);
    // Every minute, not every half: once for the relay and once for the scanner.
    expect(chain.finalAsked).toBeLessThanOrEqual(22);
    expect(chain.finalAsked).toBeGreaterThanOrEqual(16);
    expect(warned).toEqual([]);
  });

  it.each(['newest', 'branch'] as const)(
    'that is no such thing (%s) lets no stop rest: it is offered again within two minutes after its trade is gone',
    async (finality) => {
      const { params, schedule } = await stop();
      desk.setPrice(1_790);
      const uid = await uidNow(params);
      let block = (await chain.latest()).number;
      expect(chain.settle(uid, ACCOUNT, params, schedule)).toBe(true);
      if (finality === 'branch') {
        // Another node still has the branch on which it traded long ago. On ours it traded just now.
        chain.finality = 'fails';
        await desk.pass(60);
        chain.rewind(block);
        await desk.pass(900, 60);
        desk.setPrice(1_790);
        block = (await chain.latest()).number;
        expect(chain.settle(uid, ACCOUNT, params, schedule)).toBe(true);
      }
      chain.finality = finality;
      await desk.pass(130);
      chain.rewind(block);
      desk.setPrice(1_790);
      desk.book.held.clear();
      await desk.pass(120);
      expect(desk.book.held.has(uid)).toBe(true);
    },
  );

  it('that says the same lets a sold stop and a cancelled one rest for an hour', async () => {
    const other = await stop('1750', '0.5');
    await sold(3);
    desk.setPrice(1_740);
    expect(desk.asAccount(WALLET, [invalidate(await uidNow(other.params))]).ok).toBe(true);
    await desk.pass(1_000, 60);
    chain.finalAsked = 0;
    let asked = 0;
    const { filled } = chain;
    chain.filled = async (uid, at) => {
      asked++;
      return filled(uid, at);
    };
    await desk.pass(600);
    expect(asked).toBe(0);
  });
});

it('the tables keep each piece of a trade once, also when blocks are read twice', async () => {
  const params = foreign('in pieces', { wallet: WALLET, stranger: STRANGER }, chain.time, 1n);
  await agree(params);
  desk.approve(WETH, WALLET, eth(1));
  desk.setPrice(1_790);
  const uid = await uidNow(params);
  chain.settle(
    uid,
    ACCOUNT,
    params,
    scheduleId({ funder: WALLET, handler: params.handler, account: ACCOUNT, salt: params.salt }),
    eth(0.2),
  );
  chain.settle(uid, ACCOUNT, params, null, eth(0.2));
  for (let i = 0; i < 3; i++) await desk.settle();
  const [row] = await transact(sql, (tx) => tx<{ count: number }[]>`SELECT count(*)::int AS count FROM fills`);
  expect(row!.count).toBe(2);
});

// Catches: the network takes back the blocks in which somebody ended an order, after they brought its money home. It would run on without it.
it('money that comes home ends its order in the same transaction, for as long as the network can take the ending back', async () => {
  const { id, schedule } = await stop();
  desk.setPrice(1_790);
  expect(chain.send(STRANGER, COW.poller.address, fundingCall(schedule)).ok).toBe(true);
  await desk.settle();
  const block = (await chain.latest()).number;
  send((await desk.end(WALLET, id)).steps);
  await desk.settle();
  const { steps } = await desk.home(WALLET);

  chain.rewind(block);
  expect(await chain.planAgreed(ACCOUNT, id)).toBe(true);
  send(steps);
  expect(await chain.balance(WETH.address, WALLET)).toBe(eth(20));
  expect(await chain.planAgreed(ACCOUNT, id)).toBe(false);

  // Once the ending is in a final block, the homecoming carries nothing more than the money.
  await desk.settle();
  await desk.pass(1_000, 60);
  chain.give(WETH, ACCOUNT, eth(1));
  await desk.settle();
  expect((await desk.home(WALLET)).steps[0]!.data).not.toContain(id.slice(2));
});
