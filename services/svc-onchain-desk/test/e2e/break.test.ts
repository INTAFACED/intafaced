import { spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { OrderView, Step } from '@intafaced/onchain-desk-contract';
import { encodeFunctionData, getAddress, maxUint256, toHex, type Address, type Hex } from 'viem';
import { Chain } from '../../src/chain/chain.js';
import { COW } from '../../src/chain/network.js';
import { COMPOSABLE_ABI, SETTLEMENT_ABI } from '../../src/cow/abi.js';
import { orderOfStop } from '../../src/cow/plan.js';
import { orderUid } from '../../src/cow/order.js';
import {
  approve,
  encodeRepeat,
  encodeStop,
  endOf,
  fundingCall,
  planId,
  readTerms,
  scheduleId,
  startCalls,
  throughAccount,
  transferCall,
  type RepeatTerms,
  STOP_ORDER,
  type StopTerms,
} from '../../src/cow/plan.js';
import { hexOf } from '@intafaced/feature-kit';
import type { Held } from '../support/fake-cow.js';
import { must } from '../../src/must.js';
import { USDC, WETH } from '../support/local-chain.js';
import { COW_STOP, cowStop } from '../support/cow-stop.js';
import { DAY, eth, HOUR, usdc, World, type Customer } from '../support/world.js';

/** Ways to mislead somebody or to use an order against them, one test for each. */
let w: World;
let thief: Customer;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  thief = await w.customer();
});
afterAll(() => w?.stop());
beforeEach(async () => {
  if (w.processes.size === 0) await w.start();
  w.cow.solving = false;
  await w.chain.setPrice(2_000);
});

const NO_APP_DATA = toHex(0n, { size: 32 });
const poll = (schedule: Hex) => thief.send(COW.poller.address, fundingCall(schedule));
const stopSteps = async (c: Customer, id: Hex) =>
  (await w.ok<{ steps: Step[] }>('POST', `/v1/plans/${id}/stop`, { wallet: c.address })).steps;
/** As the page does it: while something is still being counted, it asks again. */
const withdrawal = (c: Customer, input: { othersAreDone?: boolean } = {}) =>
  w.counted<{ steps: Step[] }>('POST', `/v1/wallets/${c.address}/withdrawal`, input);
const refused = (code: string, message = '') => ({
  status: 409,
  body: { error: { code: `onchain_desk.${code}`, message: expect.stringContaining(message) } },
});

const scheduleOf = async (c: Customer, id: Hex): Promise<Hex> => {
  await c.untilPlan(id, 'the order', () => true);
  const [row] = await w.sql<{ schedule: Hex }[]>`SELECT schedule FROM schedules WHERE plan = ${id}`;
  return row!.schedule;
};
/** A stranger moves the money of the part that is due into the customer's order account. */
async function fund(c: Customer, id: Hex): Promise<void> {
  expect((await poll(await scheduleOf(c, id))).status).toBe('success');
  await c.untilPlan(id, 'its money to be seen', (p) => p.parts.some((part) => part.funded));
}
async function heldOf(c: Customer, id: Hex): Promise<Held> {
  const [account, schedule] = [await c.orderAccount(), await scheduleOf(c, id)];
  return w.until('the order at CoW', async () =>
    w.cow.heldFor(account).find((h) => h.hooks.some((hook) => hook.callData.toLowerCase().includes(schedule.slice(2)))),
  );
}

const repeatTerms = (c: Customer, change: Partial<RepeatTerms>): RepeatTerms => ({
  sellToken: USDC.address,
  buyToken: WETH.address,
  receiver: c.address,
  sellPerPart: usdc(100),
  leastPerPart: 0n,
  parts: 1,
  firstAt: 0,
  every: DAY,
  openFor: HOUR,
  toleranceBps: 100,
  appData: NO_APP_DATA,
  ...change,
});
const stopTerms = (c: Customer, change: Partial<StopTerms>): StopTerms => ({
  sellToken: WETH.address,
  buyToken: USDC.address,
  receiver: c.address,
  sellAmount: eth(1),
  leastAmount: usdc(1_000),
  trigger: eth(1_800),
  validTo: 4_000_000_000,
  appData: NO_APP_DATA,
  ...change,
});

/** An order that the customer agrees to in another app. Without `paidByWallet` its money would come from somewhere else. */
async function madeElsewhere(c: Customer, handler: Address, staticInput: Hex, paidByWallet = true, sellToken = USDC.address): Promise<Hex> {
  const params = { handler, salt: toHex(777n, { size: 32 }), staticInput };
  const account = await c.orderAccount();
  const calls = startCalls({ params, epoch: 0n, wallet: c.address, account, sellToken, allow: maxUint256 });
  const { status } = await c.send(COW.accounts.address, throughAccount(paidByWallet ? calls : calls.slice(0, 2)));
  expect(status).toBe('success');
  return scheduleId({ funder: c.address, handler, account, salt: params.salt });
}

/** Other blocks take the place of everything since the snapshot. */
async function replaceBlocks(since: Hex): Promise<void> {
  await w.chain.client.revert({ id: since });
  await w.chain.client.setNextBlockTimestamp({ timestamp: BigInt((await w.chain.now()) + 5) });
  await w.chain.client.mine({ blocks: 40 });
}

describe('the order account that all orders share', () => {
  it('ending one order leaves the money of the next alone, even when that money came after the click', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    const now = await w.chain.now();
    const first = await c.repeat({ parts: 2, firstAt: now + 300 });
    const second = await c.repeat({ parts: 1, firstAt: now + 310 });
    await w.chain.goTo(first.firstAt);
    await fund(c, first.planId);
    const steps = await stopSteps(c, first.planId);

    expect(await w.cow.fill(await heldOf(c, first.planId))).toBe(true);
    await w.chain.goTo(second.firstAt);
    await fund(c, second.planId);
    await c.do(steps);
    expect(await c.units(USDC, account)).toBe(usdc(100));
    const transfer = transferCall(USDC.address, { to: c.address, units: 0n }).callData.slice(2, 10);
    expect(steps.map((s) => s.data).join('')).not.toContain(transfer);

    expect(await w.cow.fill(await heldOf(c, second.planId))).toBe(true);
    await c.untilPlan(first.planId, 'stopped', (p) => p.state === 'stopped');
    await c.untilPlan(second.planId, 'the other one filled', (p) => p.state !== 'active' && p.partsFilled === 1);
    expect(await c.units(USDC)).toBe(usdc(800));
  });

  it('gives back what no order needs while one still runs, never what it fetched, and everything afterwards', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    await w.chain.give(account, USDC.address, usdc(5));
    const plan = await c.repeat({ parts: 1 });
    await w.settled();
    expect((await c.view()).balances[0]).toMatchObject({ account: '5', home: 'free', free: '5' });
    const early = await withdrawal(c);
    await w.chain.goTo(plan.firstAt);
    await fund(c, plan.planId);
    // It was drafted before the order fetched its money, so it moves nothing now.
    expect((await c.send(early.body.steps[0]!.to, early.body.steps[0]!.data)).status).toBe('reverted');
    await w.settled();
    expect((await c.view()).balances[0]).toMatchObject({ account: '105', home: 'free', free: '5' });
    await c.do((await withdrawal(c)).body.steps);
    expect([await c.units(USDC, account), await c.units(USDC)]).toEqual([usdc(100), usdc(905)]);
    await w.settled();
    expect(await withdrawal(c)).toMatchObject(refused('nothing_waiting', 'can still trade'));

    await c.do(await stopSteps(c, plan.planId));
    await w.settled();
    const { status, body } = await withdrawal(c);
    expect(status).toBe(200);
    await c.do(body.steps);
    expect(await c.units(USDC, account)).toBe(0n);
    expect(await c.units(USDC)).toBe(usdc(1_005));
  });

  it('keeps the money of an order made in another app until the customer says that it is done', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    const ours = await c.repeat({ sellPerPart: '50', parts: 2, firstAt: (await w.chain.now()) + DAY });
    await c.do([
      { label: '', to: USDC.address, data: approve(USDC.address, COW.poller.address, usdc(500)).callData, value: '0', onlyIf: null },
    ]);
    const firstAt = (await w.chain.now()) + 200;
    // More parts than this desk makes or reads.
    const theirs = await madeElsewhere(c, w.chain.repeatOrder, encodeRepeat(repeatTerms(c, { parts: 1_001, firstAt })));
    await w.chain.goTo(firstAt);
    expect((await poll(theirs)).status).toBe('success');
    await w.settled();

    await c.do(await stopSteps(c, ours.planId));
    expect(await c.units(USDC, account)).toBe(usdc(100));
    await w.settled();
    expect(await withdrawal(c)).toMatchObject(refused('other_app'));
    expect(await withdrawal(c, { othersAreDone: false })).toMatchObject(refused('other_app'));
    const { status, body } = await withdrawal(c, { othersAreDone: true });
    expect(status).toBe(200);
    await c.do(body.steps);
    expect(await c.units(USDC)).toBe(usdc(1_000));
  });

  it('asks the same about an order of a kind we have never seen', async () => {
    const c = await w.customer();
    await w.chain.give(await c.orderAccount(), USDC.address, usdc(5));
    await madeElsewhere(c, '0x000000000000000000000000000000000000dEaD', '0x1234', false);
    await w.settled();
    expect(await withdrawal(c)).toMatchObject(refused('other_app'));
    const { status, body } = await withdrawal(c, { othersAreDone: true });
    expect(status).toBe(200);
    await c.do(body.steps);
    expect(await c.units(USDC)).toBe(usdc(1_005));
  });

  it('refuses an old withdrawal once the money of a new order has come in', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    await w.chain.give(account, USDC.address, usdc(100));
    const { steps } = await w.ok<{ steps: Step[] }>('POST', `/v1/wallets/${c.address}/withdrawal`, {});
    const plan = await c.repeat({ parts: 1 });
    await w.chain.goTo(plan.firstAt);
    await fund(c, plan.planId);

    expect(steps).toHaveLength(1);
    expect((await c.send(steps[0]!.to, steps[0]!.data)).status).toBe('reverted');
    expect(await c.units(USDC, account)).toBe(usdc(200));
    expect(await w.cow.fill(await heldOf(c, plan.planId))).toBe(true);
    await c.untilPlan(plan.planId, 'the new order filled', (p) => p.state !== 'active' && p.partsFilled === 1);
  });

  it('shows the right one of two equal orders as filled when a solver takes the money of the other', async () => {
    const c = await w.customer();
    const firstAt = (await w.chain.now()) + 300;
    const first = await c.repeat({ parts: 1, firstAt });
    const second = await c.repeat({ parts: 1, firstAt });
    await w.chain.goTo(firstAt);
    const held = await heldOf(c, first.planId);
    await fund(c, second.planId);
    expect(await w.cow.settle(held, (await w.cow.offer(held)).toUser, { hooks: [] })).not.toBeNull();
    await w.settled();

    const { plans } = await c.view();
    expect(plans.find((p) => p.id === first.planId)).toMatchObject({
      state: 'settling',
      parts: [{ state: 'filled', fill: { sold: '100', settled: false } }],
    });
    expect(plans.find((p) => p.id === second.planId)).toMatchObject({
      state: 'active',
      note: expect.stringContaining('cannot trade'),
      parts: [{ state: 'open', fill: null }],
    });
  });

  it('counts a running order that is older than a hundred others', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    const plan = await c.repeat({ parts: 3 });
    await w.chain.give(account, USDC.address, usdc(5));
    await w.settled();
    const terms = repeatTerms(c, { firstAt: (await w.chain.now()) - 2 * DAY });
    const staticInput = encodeRepeat(terms);
    for (let i = 1; i <= 120; i++) {
      const params = { handler: w.chain.repeatOrder, salt: toHex(BigInt(i), { size: 32 }), staticInput };
      const id = planId(params);
      await w.sql`
        INSERT INTO plans (account, plan, handler, salt, static_input, ends_at, block_number, tx_hash)
        SELECT account, ${id}, handler, ${params.salt}, ${staticInput}, ${endOf({ kind: 'repeat', ...terms })}::bigint, block_number + 1, tx_hash
        FROM plans WHERE plan = ${plan.planId}`;
      await w.sql`
        INSERT INTO schedules (schedule, epoch, account, wallet, plan, block_number)
        SELECT ${scheduleId({ funder: c.address, handler: params.handler, account, salt: params.salt })}, epoch, account, wallet, ${id}, block_number + 1
        FROM schedules WHERE plan = ${plan.planId}`;
    }
    const view = await c.view();
    expect(view.plans.find((p) => p.id === plan.planId)).toMatchObject({ state: 'active' });
    expect(view.balances[0]).toMatchObject({ neededForPlans: '300', account: '5', home: 'free', free: '5' });
  });
});

describe('a stop whose price feed fails for a while', () => {
  it.each([
    ['zero', 0n],
    ['negative', -100n],
    ['one unit more than the contract takes', 2n ** 64n],
  ])('sells within seconds after a price that is %s, once the real price is below the trigger', async (_what, answer) => {
    w.cow.solving = true;
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    await w.chain.send(WETH.feed, 'push', [answer]);
    // The contract sells nothing by it, so the page may not say that all is well.
    await c.untilPlan(stop.planId, 'that it can’t sell', (p) => p.note?.startsWith('There is no price now that is new enough') ?? false);
    await w.rounds();
    expect(await c.units(WETH)).toBe(eth(2));
    await w.chain.setPrice(1_790);
    await w.until('the sale', async () => (await c.units(WETH)) === eth(1), { seconds: 20 });
  });

  it('sells within seconds after a price that was too old', async () => {
    w.cow.solving = true;
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    await w.chain.goTo((await w.chain.now()) + 26 * HOUR);
    await w.rounds();
    expect(await c.units(WETH)).toBe(eth(2));
    await w.chain.setPrice(1_790);
    await w.until('the sale', async () => (await c.units(WETH)) === eth(1), { seconds: 20 });
  });

  // Catches: one age limit for both feeds, so that a price which is hours older than its own feed allows still sells.
  it('waits while the price of ETH is older than its own feed may be, though the dollar’s is new', async () => {
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    // Below the trigger ten hours ago, and nothing since. Meanwhile the market is far above it.
    await w.chain.setPrice(1_790, 2_100);
    await w.chain.goTo((await w.chain.now()) + 10 * HOUR);
    await w.chain.send(USDC.feed, 'push', [100_000_000n]);
    w.cow.solving = true;
    await w.rounds();
    expect(await c.units(WETH)).toBe(eth(2));
    // Its feed answers again, and it is below.
    await w.chain.setPrice(1_790);
    await w.until('the sale', async () => (await c.units(WETH)) === eth(1), { seconds: 20 });
  });
});

describe('numbers at the edge', () => {
  it('a repeated order too large to write down is refused, not an error of ours', async () => {
    const c = await w.customer({});
    const body = {
      wallet: c.address,
      sellToken: USDC.address,
      buyToken: WETH.address,
      sellPerPart: '100000000000000000',
      parts: 1_000,
      everySeconds: DAY,
      openForSeconds: HOUR,
      toleranceBps: 100,
      firstAt: null,
      leastPerPart: null,
    };
    expect((await w.call('POST', '/v1/plans/repeat', body)).status).toBe(400);
  });

  it.each<[string, (c: Customer, now: number) => [Address, Hex]]>([
    ['a stop with a trigger of zero', (c) => [STOP_ORDER, encodeStop(stopTerms(c, { trigger: 0n }))]],
    [
      'the largest parts our contract takes',
      (c, now) => [w.chain.repeatOrder, encodeRepeat(repeatTerms(c, { sellPerPart: 2n ** 112n - 1n, parts: 1_000, firstAt: now + DAY }))],
    ],
    [
      'a stop with the largest numbers there are',
      (c) => [STOP_ORDER, encodeStop(stopTerms(c, { sellAmount: maxUint256, leastAmount: maxUint256, trigger: maxUint256 }))],
    ],
  ])('%s, made elsewhere, does not break the page of its wallet', async (_what, make) => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 2 });
    await madeElsewhere(c, ...make(c, await w.chain.now()));
    await w.settled();
    const { status, body } = await w.call('GET', `/v1/wallets/${c.address}`);
    expect(status).toBe(200);
    expect(body.plans.map((p: { id: Hex }) => p.id)).toContain(plan.planId);
  });

  it('a quote that the network’s cost eats up is refused without a price below zero', async () => {
    const c = await w.customer();
    const { status, body } = await w.call('POST', '/v1/quotes', {
      wallet: c.address,
      sellToken: USDC.address,
      buyToken: WETH.address,
      sellAmount: '0.050001',
      slippageBps: 50,
    });
    expect(status).toBe(409);
    expect(body.error!.message).not.toMatch(/[-−]/);
  });
});

describe('signed orders', () => {
  it('that just filled are not in the next approval, even before the trade is counted', async () => {
    const c = await w.customer();
    await c.order({ sellAmount: '500', atLeast: '0.24' });
    const held = await w.until('the order at CoW', async () => w.cow.heldFor(c.address)[0]);
    expect(await w.cow.fill(held)).toBe(true);
    const { steps } = await c.draft({ sellAmount: '200', atLeast: '0.098' });
    expect(steps.map((s) => s.data)).toEqual([approve(USDC.address, COW.vaultRelayer.address, usdc(200)).callData]);
  });

  it.each(['cancelled', 'filled'] as const)('that are %s on the chain are neither asked about nor sent to CoW again', async (end) => {
    const c = await w.customer();
    const { uid } = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: 300 * DAY });
    await c.untilOrder(uid, 'open');
    if (end === 'filled') expect(await w.cow.fill(w.cow.heldFor(c.address)[0]!)).toBe(true);
    else await c.do([(await w.ok<{ onChain: Step }>('POST', `/v1/orders/${uid}/cancellation`)).onChain]);
    await c.untilOrder(uid, end);
    const lookNow = async () => {
      await w.sql`UPDATE signed_orders SET next_try_at = now() WHERE uid = ${uid}`;
      await w.rounds();
    };
    // One look to see on the chain that it is over.
    await w.settled();
    await lookNow();

    w.cow.orders.delete(uid as Hex);
    const asked = vi.spyOn(w.cow.orders, 'get');
    try {
      await lookNow();
      expect(asked.mock.calls.flat()).not.toContain(uid);
    } finally {
      asked.mockRestore();
    }
    expect(w.cow.posts.filter((p) => p === uid)).toHaveLength(1);
    expect(await w.ok('GET', `/v1/orders/${uid}`)).toMatchObject({ state: end });
  });
});

describe('what a customer took away', () => {
  it('stopping one order never raises an approval again', async () => {
    const c = await w.customer();
    const first = await c.repeat({ parts: 2, sellPerPart: '10' });
    const second = await c.repeat({ parts: 2, sellPerPart: '20' });
    await c.untilPlan(second.planId, 'both', () => true);
    await c.do([{ label: '', to: USDC.address, data: approve(USDC.address, COW.poller.address, 0n).callData, value: '0', onlyIf: null }]);
    expect(await stopSteps(c, first.planId)).toHaveLength(1);
    // Nor does "take away what nothing needs". The page says what is short, and more is allowed only by whoever reads how much.
    expect((await w.ok('POST', `/v1/wallets/${c.address}/approval`, { to: 'needed' })).steps).toEqual([]);
    expect((await c.view()).balances[0]).toMatchObject({ allowedForPlans: '0', neededForPlans: '60', planApproval: 'low' });
  });

  it('an open order is shown before a hundred newer ones that are over', async () => {
    const c = await w.customer();
    const { uid } = await c.order({ sellAmount: '100', atLeast: '0.0525', validForSeconds: 300 * DAY });
    await c.untilOrder(uid, 'open');
    await w.sql`
      INSERT INTO signed_orders (uid, wallet, kind, sell_token, buy_token, sell_units, buy_units, valid_to, app_data, signature, state, created_at)
      SELECT '0x' || lpad(to_hex(n), 112, '0'), wallet, kind, sell_token, buy_token, sell_units, buy_units, 1000, app_data, signature, 'expired',
             now() + interval '1 minute'
      FROM signed_orders, generate_series(1, 120) n WHERE uid = ${uid}`;
    expect((await c.view()).orders.map((o) => o.uid)).toContain(uid);
  });
});

describe('one order and the approval of another', () => {
  it('a new order is never sent without its own approval, so an earlier one keeps its own', async () => {
    const c = await w.customer({ weth: 3 });
    await c.stop({ sellAmount: '1', trigger: '1800' });
    const { steps } = await c.draftStop({ sellAmount: '1', trigger: '1900' });
    expect(steps.map((s) => s.to)).toEqual([WETH.address, COW.accounts.address]);
    expect(steps[0]!.data).toBe(approve(WETH.address, COW.poller.address, eth(2)).callData);
    // The customer refuses the approval, and with it the order: its own question says no.
    const answer = async () =>
      (await w.chain.client.call({ to: steps[1]!.onlyIf!.to as Address, data: steps[1]!.onlyIf!.data as Hex })).data;
    expect(await answer()).not.toBe(steps[1]!.onlyIf!.result);
    await c.do([steps[0]!]);
    expect(await answer()).toBe(steps[1]!.onlyIf!.result);
    await c.do([steps[1]!]);

    w.cow.solving = true;
    await w.chain.setPrice(1_890);
    await w.until('the new stop', async () => (await c.units(WETH)) === eth(2));
    expect((await c.judged()).balances[1]).toMatchObject({ allowedForPlans: '1', neededForPlans: '1', planApproval: 'right' });
    await w.chain.setPrice(1_790);
    await w.until('the earlier stop', async () => (await c.units(WETH)) === eth(1));
  });

  it('an approval for an order that ended without trading is shown as too much, and can be lowered', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 1 });
    await c.untilPlan(plan.planId, 'the order', () => true);
    await w.chain.goTo(plan.firstAt + HOUR + 10);
    await c.untilPlan(plan.planId, 'its end', (p) => p.state === 'finished');
    expect((await c.judged()).balances[0]).toMatchObject({ allowedForPlans: '100', neededForPlans: '0', planApproval: 'high' });
    await c.do((await w.ok<{ steps: Step[] }>('POST', `/v1/wallets/${c.address}/approval`, { to: 'needed' })).steps);
    expect((await c.judged()).balances[0]).toMatchObject({ allowedForPlans: '0', planApproval: 'right' });
  });

  it('orders whose account lets CoW take nothing need nothing, and what waits there can come home', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    const plan = await c.repeat({ parts: 3 });
    await w.chain.goTo(plan.firstAt);
    await fund(c, plan.planId);
    await c.do([
      {
        label: '',
        to: COW.accounts.address,
        data: throughAccount([approve(USDC.address, COW.vaultRelayer.address, 0n)]),
        value: '0',
        onlyIf: null,
      },
      { label: '', to: USDC.address, data: approve(USDC.address, COW.poller.address, 0n).callData, value: '0', onlyIf: null },
    ]);
    const { balances, plans } = await c.judged();
    expect(balances[0]).toMatchObject({ allowedForPlans: '0', neededForPlans: '0', planApproval: 'right', home: 'free' });
    expect(plans[0]!.note).toContain('cannot trade');
    expect((await w.ok('POST', `/v1/wallets/${c.address}/approval`, { to: 'needed' })).steps).toEqual([]);
    await w.settled();
    // A new order would wake the old one, so it is refused until that has ended.
    const refusal = await c.draftRepeat().catch((err: Error) => err.message);
    expect(refusal).toContain('Stop them here first');
    // Bringing its money home ends it as well.
    await c.do((await w.ok<{ steps: Step[] }>('POST', `/v1/wallets/${c.address}/withdrawal`, {})).steps);
    expect(await c.units(USDC)).toBe(usdc(1_000));
    expect(await c.units(USDC, account)).toBe(0n);
    await w.settled();
    const next = await c.repeat({ parts: 1 });
    await c.untilPlan(next.planId, 'the next order', (p) => p.state === 'active');
    expect((await c.view()).plans.filter((p) => p.state === 'active').map((p) => p.id)).toEqual([next.planId]);
  });
});

describe('blocks that are replaced after everything was over', () => {
  it('a stop whose trade is gone is offered to CoW again within minutes, not after an hour', async () => {
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    await w.chain.setPrice(1_790);
    const { uid } = await heldOf(c, stop.planId);
    await w.settled();
    const before = await w.chain.client.snapshot();
    expect(await w.cow.fill(w.cow.orders.get(uid)!)).toBe(true);
    // Our relay looks again and sees the trade, twice.
    for (let i = 0; i < 2; i++) {
      await w.chain.goTo((await w.chain.now()) + 70);
      await w.rounds(3);
    }
    w.cow.orders.delete(uid);
    await replaceBlocks(before);
    const gone = await w.chain.now();
    // Under the trigger, and far enough above 3% under it that our own fee fits in between.
    await w.chain.setPrice(1_770);
    const again = await w.until('the stop at CoW again', async () => {
      await w.chain.goTo((await w.chain.now()) + 20);
      return w.cow.orders.get(uid);
    });
    expect((await w.chain.now()) - gone).toBeLessThan(600);
    expect(await w.cow.fill(again)).toBe(true);
  });

  it('an order whose trade is gone and whose time is not over any more is open again, and can be cancelled', async () => {
    const c = await w.customer();
    const order = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: HOUR });
    await c.untilOrder(order.uid, 'open');
    await w.settled();
    const before = await w.chain.client.snapshot();
    const held = w.cow.heldFor(c.address)[0]!;
    expect(await w.cow.fill(held)).toBe(true);
    await w.chain.goTo(order.validTo + 5);
    await w.settled();
    // Time to close it in our own tables as well.
    await w.rounds();
    expect(await w.ok('GET', `/v1/orders/${order.uid}`)).toMatchObject({ state: 'filled' });

    held.status = 'open';
    await replaceBlocks(before);
    await c.untilOrder(order.uid, 'open');
    expect(await w.chain.now()).toBeLessThan(order.validTo);
    // Forty blocks came at once. The page says that we are catching up until all of them are counted.
    await w.until('everything to be counted again', async () => !(await c.view()).late);
    expect((await c.view()).balances[0]).toMatchObject({ wallet: '1000', neededForOrders: '100' });
    await c.do([(await w.ok<{ onChain: Step }>('POST', `/v1/orders/${order.uid}/cancellation`)).onChain]);
    await c.untilOrder(order.uid, 'cancelled');
    expect(await w.cow.settle(held, (await w.cow.offer(held)).toUser)).toBeNull();
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
  });

  // Catches: "cancelled for good" while the network can still take the cancelling back, and then the order sells after all.
  it('an order whose cancelling is gone is open again, and nobody was told before that it was over for good', async () => {
    const c = await w.customer();
    const order = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: HOUR });
    await c.untilOrder(order.uid, 'open');
    await w.settled();
    w.cow.solving = false;
    try {
      const cancel = async () => {
        await c.do([(await w.ok<{ onChain: Step }>('POST', `/v1/orders/${order.uid}/cancellation`)).onChain]);
        return c.untilOrder(order.uid, 'cancelled');
      };
      const before = await w.chain.client.snapshot();
      expect(await cancel()).toMatchObject({
        settled: false,
        mayStillTrade: false,
        note: expect.stringContaining('not in a final block yet'),
      });
      await replaceBlocks(before);
      expect(await c.untilOrder(order.uid, 'open')).toMatchObject({ settled: false, note: null });
      await cancel();
      const last = await w.until('the cancelling to be final', async () => {
        await w.chain.goTo((await w.chain.now()) + 60);
        const seen = await w.ok<OrderView>('GET', `/v1/orders/${order.uid}`);
        return seen.settled && seen;
      });
      expect(last).toMatchObject({ state: 'cancelled', settled: true, note: null });
      expect(await w.chain.now()).toBeLessThan(order.validTo);
      const held = w.cow.heldFor(c.address)[0]!;
      expect(await w.cow.settle(held, (await w.cow.offer(held)).toUser)).toBeNull();
      expect(await w.moved(USDC, { from: c.address })).toEqual([]);
    } finally {
      w.cow.solving = true;
    }
  });

  it('a part whose trade is gone is offered to CoW again while it is still open', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 2 });
    await w.chain.goTo(plan.firstAt);
    const { uid } = await heldOf(c, plan.planId);
    await w.settled();
    const before = await w.chain.client.snapshot();
    expect(await w.cow.fill(w.cow.orders.get(uid)!)).toBe(true);
    await c.untilPlan(plan.planId, 'the first part', (p) => p.parts[0]!.state === 'filled');
    // Time for the relay to look again and see the trade.
    await w.chain.goTo((await w.chain.now()) + 120);
    await w.rounds();

    w.cow.orders.delete(uid);
    await replaceBlocks(before);
    const again = await w.until('the part at CoW again', async () => {
      await w.chain.goTo((await w.chain.now()) + 20);
      return w.cow.orders.get(uid);
    });
    expect(await w.cow.fill(again)).toBe(true);
    await c.untilPlan(plan.planId, 'the first part again', (p) => p.parts[0]!.state === 'filled');
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
  });
});

describe('somebody who asks without end', () => {
  afterEach(() => w.kill());

  it.each<['GET' | 'POST', string, object?]>([
    ['GET', '/v1/desk'],
    ['GET', '/v1/orders/:uid'],
    ['POST', '/v1/orders/:uid/cancellation'],
    ['POST', '/v1/orders/:uid/cancel', { signature: `0x${'11'.repeat(65)}` }],
  ])('%s %s: is told to wait', async (method, path, body) => {
    const c = await w.customer();
    const { uid } = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: DAY });
    await w.kill();
    await w.start({ env: { ONCHAIN_DESK_READS_PER_MINUTE: '2' } });
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await w.call(method, path.replace(':uid', uid), body)).status);
    expect(statuses[0]).not.toBe(429);
    // Two in a minute, and a new minute may begin on the way.
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(6);
  });
});

describe('with our server dead', () => {
  it('the customer ends a stop whose money was already fetched, and brings that money home', async () => {
    const c = await w.customer({ weth: 2 });
    const account = await c.orderAccount();
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    const schedule = await scheduleOf(c, stop.planId);
    const { withoutUs } = await c.view();
    await w.chain.setPrice(1_790);
    const held = await heldOf(c, stop.planId);
    await w.kill();

    expect((await poll(schedule)).status).toBe('success');
    expect(await c.units(WETH, account)).toBe(eth(1));
    const { toUser } = await w.cow.offer(held);
    const before = await w.chain.client.snapshot();
    expect(await w.cow.settle(held, toUser), 'before the customer ends it').not.toBeNull();
    await w.chain.client.revert({ id: before });

    await c.do(withoutUs.end);
    expect(await w.cow.settle(held, toUser), 'after the customer ended it').toBeNull();
    for (const home of withoutUs.home) {
      const units = await w.cow.balance(home.token as Address, account);
      if (units === 0n) continue;
      const { status } = await c.send(home.to, `${home.before}${toHex(units, { size: 32 }).slice(2)}${home.after}`);
      expect(status).toBe('success');
    }
    expect(await c.units(WETH)).toBe(eth(2));
    expect(await c.units(WETH, account)).toBe(0n);
    expect(await c.units(USDC, account)).toBe(0n);
  });

  it('the same with nothing but a node and our small program', async () => {
    const c = await w.customer({ usdc: 1_000, weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    const later = await c.stop({ sellAmount: '0.5', trigger: '1800' });
    const weekly = await c.repeat({ parts: 2 });
    const signed = await c.order({ sellAmount: '100', atLeast: '0.05', validForSeconds: 86_400 });
    await c.untilOrder(signed.uid, 'open');
    const [schedule, next] = [await scheduleOf(c, stop.planId), await scheduleOf(c, later.planId)];
    await w.chain.setPrice(1_790);
    const held = await heldOf(c, stop.planId);
    await w.kill();
    expect((await poll(schedule)).status).toBe('success');
    // Of the second stop nothing was fetched yet, and it could be.
    const before = await w.chain.client.snapshot();
    expect((await poll(next)).status).toBe('success');
    await w.chain.client.revert({ id: before });

    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, RELAY_RPC_URL: w.chain.url, RELAY_WALLET: c.address };
    const said = spawnSync(process.execPath, ['dist/without-us.js'], { env, encoding: 'utf8' });
    const steps = said.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { what: string; to: string; data: string });
    expect(steps.map((s) => s.what.split(' ')[0])).toEqual(['End', 'Take', 'Take', 'Take', 'Take', 'Bring']);
    for (const [i, step] of steps.entries()) {
      expect((await c.send(step.to, step.data)).status).toBe('success');
      // From the first one on CoW fetches nothing more for it.
      if (i === 0) expect((await poll(next)).status).toBe('reverted');
    }
    expect(await w.cow.settle(held, (await w.cow.offer(held)).toUser)).toBeNull();
    const order = must(w.cow.orders.get(hexOf(signed.uid)), 'the signed order');
    expect(await w.cow.settle(order, (await w.cow.offer(order)).toUser), 'one that was signed').toBeNull();
    // A later permission wakes none of them.
    const account = await c.orderAccount();
    const chain = new Chain(w.chain.url, 1_000);
    const agreed = await Promise.all([stop, later, weekly].map((p) => chain.planAgreed(getAddress(account), p.planId)));
    expect(agreed).toEqual([false, false, false]);
    expect(await c.units(WETH)).toBe(eth(2));
    expect(await c.units(USDC)).toBe(usdc(1_000));
    expect(await c.units(WETH, account)).toBe(0n);
  });
});

/** On the real contracts. Every other way into the same is in `test/memory/found.test.ts`. */
it('a sale is said for good only when it is in a final block, and until then the stop can be stopped', async () => {
  const c = await w.customer({ weth: 2 });
  const { planId: id } = await c.stop({ sellAmount: '1', trigger: '1800' });
  await c.untilPlan(id, 'the stop', () => true);
  w.cow.solving = true;
  await w.chain.setPrice(1_790);
  const sold = await c.untilPlan(id, 'the sale', (p) => p.parts[0]!.fill !== null);
  expect(sold).toMatchObject({ state: 'settling', canStop: true, parts: [{ state: 'filled', fill: { settled: false } }] });
  expect(sold.note).toContain('not in a final block yet');
  await w.chain.client.mine({ blocks: 70, interval: 12 });
  const done = await c.untilPlan(id, 'the final block', (p) => p.state === 'finished');
  expect(done).toMatchObject({ canStop: false, note: null, parts: [{ fill: { settled: true } }] });
});

describe('orders that this desk could not have made, and orders that were cancelled', () => {
  const asAccount = (c: Customer, target: Address, callData: Hex) =>
    c.do([{ label: '', to: COW.accounts.address, data: throughAccount([{ target, callData }]), value: '0', onlyIf: null }]);

  it('a stop that sells in pieces is never called finished, blocks its money, tells both pieces, and can be ended here', async () => {
    const c = await w.customer({ weth: 2 });
    const account = await c.orderAccount();
    const staticInput = cowStop({
      receiver: c.address,
      sellAmount: eth(1),
      buyAmount: usdc(1_000),
      validTo: 4_000_000_000,
      strike: eth(1_800),
      appData: NO_APP_DATA,
      isPartiallyFillable: true,
    });
    const schedule = await madeElsewhere(c, COW_STOP, staticInput, true, WETH.address);
    const params = { handler: COW_STOP, salt: toHex(777n, { size: 32 }), staticInput };
    const id = planId(params);
    await c.do([
      { label: '', to: WETH.address, data: approve(WETH.address, COW.poller.address, eth(1)).callData, value: '0', onlyIf: null },
    ]);
    await w.chain.setPrice(1_790);
    expect((await poll(schedule)).status).toBe('success');
    const asked = await new Chain(w.chain.url, 1_000).ask(account, params);
    if (asked.at !== 'order') throw new Error(asked.reason);
    const { order, signature } = asked;
    expect(order.partiallyFillable).toBe(true);
    const wire = {
      ...order,
      sellAmount: String(order.sellAmount),
      buyAmount: String(order.buyAmount),
      feeAmount: '0',
      receiver: getAddress(order.receiver),
    };
    const held = { order: wire, signature, scheme: 'eip1271', owner: getAddress(account), hooks: [] } as const;
    const piece = (units: number) => w.cow.settle({ ...held, hooks: [] }, usdc(units * 1_790), { piece: eth(units) });
    expect(await piece(0.2)).not.toBeNull();
    await w.settled();
    let view = await c.view();
    expect(view.plans).toEqual([]);
    expect(view.elsewhere).toMatchObject([{ id }]);
    expect(view.balances[1]).toMatchObject({ account: '0.8', home: 'other_app' });
    expect(await withdrawal(c)).toMatchObject(refused('other_app'));

    expect(await piece(0.3)).not.toBeNull();
    await w.settled();
    view = await c.view();
    expect(
      view.notes
        .filter((n) => n.includes('were sold'))
        .map((n) => n.split(' ')[0])
        .sort(),
    ).toEqual(['0.2', '0.3']);

    await c.do(await stopSteps(c, id));
    expect(await piece(0.1)).toBeNull();
    await w.settled();
    expect(await c.view()).toMatchObject({ elsewhere: [], balances: [{}, { account: '0.5', home: 'free' }] });
    await c.do((await withdrawal(c)).body.steps);
    expect(await c.units(WETH)).toBe(eth(1.5));
  });

  it('a stop that its owner cancelled at CoW’s contract did not trade, and is not offered again', async () => {
    const c = await w.customer({ weth: 2 });
    const account = await c.orderAccount();
    const { planId: id } = await c.stop({ sellAmount: '1', trigger: '1800' });
    await c.untilPlan(id, 'the stop', () => true);
    const [row] = await w.sql<
      { static_input: Hex; handler: Address; salt: Hex }[]
    >`SELECT static_input, handler, salt FROM plans WHERE plan = ${id}`;
    const terms = readTerms({ handler: row!.handler, salt: row!.salt, staticInput: row!.static_input }, []);
    if (terms?.kind !== 'stop') throw new Error('not a stop');
    const uid = orderUid(orderOfStop(terms), account);
    await asAccount(c, COW.settlement.address, encodeFunctionData({ abi: SETTLEMENT_ABI, functionName: 'invalidateOrder', args: [uid] }));
    expect(await w.cow.filled(uid)).toBe(maxUint256);
    w.cow.solving = true;
    await w.chain.setPrice(1_790);
    await w.rounds(10);
    await w.settled();
    const { plans, balances } = await c.judged();
    expect(plans[0]).toMatchObject({ id, state: 'stopped', partsFilled: 0, canStop: true, parts: [{ state: 'cancelled', fill: null }] });
    expect(balances[1]).toMatchObject({ wallet: '2', neededForPlans: '0', planApproval: 'high' });
    expect(w.cow.posts).not.toContain(uid);
    await c.do(await stopSteps(c, id));
    await w.settled();
    expect(await c.view()).toMatchObject({ plans: [{ state: 'stopped', canStop: false }], balances: [{}, { allowedForPlans: '0' }] });
  });

  it('an order with an absurd tolerance, and many orders agreed to with one number, are shown and ended here', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    await w.chain.give(account, USDC.address, usdc(5));
    const terms = repeatTerms(c, { toleranceBps: 20_000, firstAt: (await w.chain.now()) + DAY });
    await madeElsewhere(c, w.chain.repeatOrder, encodeRepeat(terms));
    const root = toHex(7n, { size: 32 });
    await asAccount(
      c,
      COW.composable.address,
      encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'setRoot', args: [root, { location: 0n, data: '0x' }] }),
    );
    await w.settled();
    const { elsewhere, balances } = await c.view();
    expect(elsewhere).toHaveLength(2);
    expect(elsewhere[0]).toEqual({ id: root, handler: null, transaction: null });
    expect(balances[0]!.home).toBe('other_app');
    for (const { id } of elsewhere) {
      await c.do(await stopSteps(c, id as Hex));
      await w.settled();
    }
    expect(await c.view()).toMatchObject({ elsewhere: [], balances: [{ home: 'free' }, {}] });
    await c.do((await withdrawal(c)).body.steps);
    expect(await c.units(USDC)).toBe(usdc(1_005));
  });
});

describe('a price feed that falls silent', () => {
  // Catches: numbers of rounds, or a refusal, that a real feed has and our model of one doesn't.
  it('the waiting stop says that it can’t sell, and afterwards from when to when that was', async () => {
    await w.start();
    const c = await w.customer();
    await w.chain.setPrice(2_000);
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    await c.untilPlan(stop.planId, 'the stop', (p) => p.note === null);
    await w.chain.goTo((await w.chain.now()) + 7_300);
    await c.untilPlan(stop.planId, 'the old price', (p) => p.note?.startsWith('There is no price now that is new enough') ?? false);
    await w.chain.setPrice(2_000);
    const { state } = await c.untilPlan(stop.planId, 'the new price', (p) => p.note?.startsWith('This stop works again. From ') ?? false);
    expect(state).toBe('active');
    await w.kill();
  });
});
