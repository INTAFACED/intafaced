import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { encodeFunctionData, parseAbi, toHex, type Address, type Hex, maxUint256 } from 'viem';
import { COW } from '../../src/chain/network.js';
import { COMPOSABLE_ABI, POLLER_ABI } from '../../src/cow/abi.js';
import {
  approve,
  encodeRepeat,
  fundingCall,
  planId,
  scheduleId,
  startCalls,
  STOP_ORDER,
  throughAccount,
  transferCall,
  type PlanParams,
} from '../../src/cow/plan.js';
import type { Held } from '../support/fake-cow.js';
import { USDC, WETH } from '../support/local-chain.js';
import { DAY, eth, FEE_BPS, HOUR, usdc, World, type Customer } from '../support/world.js';

/**
 * Every way we could think of to take a customer's money, tried against CoW's real contracts and ours. `services/svc-onchain-desk/
 * README.md` lists them. The thief is an ordinary wallet, a dishonest solver, or our own page and server gone bad.
 */
let w: World;
let thief: Customer;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
  thief = await w.customer();
});
afterAll(() => w?.stop());
beforeEach(async () => {
  w.cow.solving = false;
  await w.chain.setPrice(2_000);
});

const poll = (schedule: Hex) => ({ to: COW.poller.address, data: fundingCall(schedule) });
const scheduleOf = async (c: Customer, id: Hex): Promise<{ schedule: Hex; params: PlanParams }> => {
  const [row] = await w.sql<{ schedule: Hex; handler: Address; salt: Hex; static_input: Hex }[]>`
    SELECT s.schedule, p.handler, p.salt, p.static_input FROM schedules s JOIN plans p USING (plan, account) WHERE s.plan = ${id}`;
  const params = { handler: row!.handler, salt: row!.salt, staticInput: row!.static_input };
  expect(row!.schedule).toBe(
    scheduleId({ funder: c.address, handler: params.handler, account: await c.orderAccount(), salt: params.salt }),
  );
  return { schedule: row!.schedule, params };
};
const held = async (owner: Address): Promise<Held> => (await w.until('the order at CoW', async () => w.cow.heldFor(owner).at(-1)))!;

/** What a dishonest solver tries: every field changed, one at a time. All of it must fail and move nothing. */
async function tamper(order: Held, wallet: Customer): Promise<void> {
  const { toUser } = await w.cow.offer(order);
  const least = BigInt(order.order.buyAmount);
  expect(await w.cow.settle(order, least - 1n), 'below the limit').toBeNull();
  expect(await w.cow.settle(order, least - 1n, { buyAmount: least - 1n }), 'a lower limit').toBeNull();
  expect(await w.cow.settle(order, toUser, { receiver: thief.address }), 'another receiver').toBeNull();
  expect(await w.cow.settle(order, toUser, { sellAmount: BigInt(order.order.sellAmount) * 2n }), 'a larger amount').toBeNull();
  expect(await w.cow.settle(order, toUser, { validTo: order.order.validTo + 60 }), 'a later end').toBeNull();
  expect(await w.moved(USDC, { from: wallet.address })).toEqual([]);
}

describe('a dishonest solver', () => {
  it('cannot change a signed order, fill it twice, or fill it after it was made impossible', async () => {
    const c = await w.customer();
    const order = await c.order({ sellAmount: '100', atLeast: '0.049' });
    const at = await held(c.address);
    await tamper(at, c);
    const { toUser } = await w.cow.offer(at);
    expect(await w.cow.settle(at, toUser)).not.toBeNull();
    // Even with a new approval in place.
    await c.do([
      { label: '', to: USDC.address, data: approve(USDC.address, COW.vaultRelayer.address, usdc(900)).callData, value: '0', onlyIf: null },
    ]);
    expect(await w.cow.settle(at, toUser), 'a second time').toBeNull();
    await c.untilOrder(order.uid, 'filled');

    const second = await c.order({ sellAmount: '101', atLeast: '0.0495' });
    const later = await held(c.address);
    const { onChain } = await w.ok('POST', `/v1/orders/${second.uid}/cancellation`);
    await c.do([onChain]);
    expect(await w.cow.settle(later, toUser), 'after the cancellation on the chain').toBeNull();
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
  });

  it('cannot change a part of a repeated order, fill it twice, late, or after it was stopped', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 3 });
    await w.chain.goTo(plan.firstAt - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt);
    const account = await c.orderAccount();
    const first = await held(account);
    await tamper(first, c);
    const { toUser } = await w.cow.offer(first);
    expect(await w.cow.settle(first, toUser)).not.toBeNull();
    expect(await w.cow.settle(first, toUser), 'a second time').toBeNull();
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);

    await w.chain.goTo(plan.firstAt + DAY - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt + DAY);
    const second = await w.until('the second part', async () => w.cow.heldFor(account)[1]);
    await w.chain.goTo(plan.firstAt + DAY + HOUR);
    expect(await w.cow.settle(second, toUser), 'after its hour').toBeNull();

    await w.chain.goTo(plan.firstAt + 2 * DAY - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt + 2 * DAY);
    const third = await w.until('the third part', async () => w.cow.heldFor(account)[2]);
    await c.untilPlan(plan.planId, 'to be known', () => true);
    await c.do((await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address })).steps);
    expect(await w.cow.settle(third, toUser), 'after it was stopped').toBeNull();
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
  });

  it('gets nothing for a stop below the least the customer agreed to, and cannot wake it early', async () => {
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800', slippageBps: 300 });
    const account = await c.orderAccount();
    await c.untilPlan(stop.planId, 'the stop', () => true);
    const { schedule } = await scheduleOf(c, stop.planId);
    expect((await thief.send(poll(schedule).to, poll(schedule).data)).status, 'taking the money before the trigger').toBe('reverted');
    await w.chain.setPrice(1_790);
    const at = await held(account);
    expect(await w.cow.settle(at, usdc(1_745))).toBeNull();
    // It was awake, and then the price recovered: asleep again.
    await w.chain.setPrice(1_900);
    expect(await w.cow.settle(at, usdc(1_800))).toBeNull();
    expect(await w.moved(WETH, { from: c.address })).toEqual([]);
  });

  it('that is not on the list cannot settle at all', async () => {
    const c = await w.customer();
    await c.order({ sellAmount: '100', atLeast: '0.049' });
    const at = await held(c.address);
    const data = w.cow.settlement(at, (await w.cow.offer(at)).toUser);
    expect((await thief.send(COW.settlement.address, data)).status).toBe('reverted');
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
  });
});

describe('a stranger', () => {
  it('can move a due part only into the customer’s own order account, once, and it still trades from there or comes home', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 2, everySeconds: 2 * HOUR });
    const account = await c.orderAccount();
    await c.untilPlan(plan.planId, 'the order', () => true);
    const { schedule } = await scheduleOf(c, plan.planId);
    const { to, data } = poll(schedule);
    expect((await thief.send(to, data)).status, 'before the first part').toBe('reverted');
    await w.chain.goTo(plan.firstAt - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt);
    for (let i = 0; i < 3; i++) {
      // A new price in between must not make it a new order.
      await w.chain.setPrice(2_000 - 10 * i);
      expect((await thief.send(to, data)).status).toBe('success');
    }
    expect(await c.units(USDC, account)).toBe(usdc(100));
    expect(await c.units(USDC)).toBe(usdc(900));

    // Nobody but the owner can take it out of there.
    const steal = [transferCall(USDC.address, { to: thief.address, units: usdc(100) })];
    const asOwner = encodeFunctionData({
      abi: parseAbi([
        'struct Call { address target; uint256 value; bytes callData; bool allowFailure; bool isDelegateCall; }',
        'function trustedExecuteHooks(Call[] calls)',
      ]),
      functionName: 'trustedExecuteHooks',
      args: [steal.map((s) => ({ target: s.target, value: 0n, callData: s.callData, allowFailure: false, isDelegateCall: false }))],
    });
    expect((await thief.send(account, asOwner)).status).toBe('reverted');
    expect((await thief.send(COW.accounts.address, throughAccount(steal))).status, 'from their own empty account').toBe('reverted');
    expect(
      (
        await thief.send(
          account,
          encodeFunctionData({
            abi: parseAbi(['function initialize(address factory)']),
            functionName: 'initialize',
            args: [thief.address],
          }),
        )
      ).status,
    ).toBe('reverted');
    expect(await c.units(USDC, account)).toBe(usdc(100));

    // The part still trades, from the money that waits.
    const at = await held(account);
    expect(await w.cow.settle(at, (await w.cow.offer(at)).toUser)).not.toBeNull();
    expect(await c.units(USDC, account)).toBe(0n);

    // The second part is moved as well, and then nobody trades it: the customer brings it back.
    await w.chain.goTo(plan.firstAt + 2 * HOUR - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt + 2 * HOUR);
    expect((await thief.send(to, data)).status).toBe('success');
    await w.chain.goTo(plan.firstAt + 3 * HOUR + 5);
    await c.untilPlan(plan.planId, 'the missed part', (p) => p.parts[1]!.state === 'missed' && p.parts[1]!.funded);
    // The network could still take the first part back, and then this could be its money. So it stays until that is final.
    expect((await c.view()).balances[0]).toMatchObject({ wallet: '800', account: '100', home: 'order' });
    expect(await w.counted('POST', `/v1/wallets/${c.address}/withdrawal`, {})).toMatchObject({
      status: 409,
      body: { error: { message: expect.stringContaining('Stop it first') } },
    });
    await w.chain.client.mine({ blocks: 70, interval: 12 });
    await c.untilPlan(plan.planId, 'the final block', (p) => p.state === 'finished');
    await c.do((await w.ok('POST', `/v1/wallets/${c.address}/withdrawal`, {})).steps);
    expect(await c.units(USDC)).toBe(usdc(900));
    expect(await w.counted('POST', `/v1/wallets/${c.address}/withdrawal`, {})).toMatchObject({
      status: 409,
      body: { error: { message: 'Nothing waits in your order account.' } },
    });
  });

  it('cannot make a customer’s approval pay for an order of their own', async () => {
    const c = await w.customer();
    await c.repeat({ parts: 3 });
    const theirs = await thief.orderAccount();
    const now = await w.chain.now();
    const params: PlanParams = {
      handler: w.chain.repeatOrder,
      salt: toHex(7n, { size: 32 }),
      staticInput: encodeRepeat({
        sellToken: USDC.address,
        buyToken: WETH.address,
        receiver: thief.address,
        sellPerPart: usdc(100),
        leastPerPart: 0n,
        parts: 1,
        firstAt: now + 1,
        every: HOUR,
        openFor: HOUR,
        toleranceBps: 100,
        appData: toHex(0n, { size: 32 }),
      }),
    };
    const schedule = { ...params, authEpoch: 0n, funder: c.address, owner: theirs };
    const direct = encodeFunctionData({
      abi: parseAbi([
        'struct Schedule { address handler; uint96 authEpoch; address funder; address owner; bytes32 salt; bytes staticInput; }',
        'function register(Schedule schedule) returns (bytes32)',
        'function registerWithSignature(Schedule schedule, uint256 deadline, bytes signature) returns (bytes32)',
      ]),
      functionName: 'register',
      args: [schedule],
    });
    expect((await thief.send(COW.poller.address, direct)).status).toBe('reverted');
    const calls = startCalls({ params, epoch: 0n, wallet: c.address, account: theirs, sellToken: USDC.address, allow: maxUint256 });
    expect((await thief.send(COW.accounts.address, throughAccount(calls))).status).toBe('reverted');
    expect(
      (
        await thief.send(
          COW.poller.address,
          poll(scheduleId({ funder: c.address, handler: params.handler, account: theirs, salt: params.salt })).data,
        )
      ).status,
    ).toBe('reverted');
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
  });

  it('cannot turn the customer’s stop button on themselves by agreeing to a copy of the order', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 3 });
    await c.untilPlan(plan.planId, 'the order', () => true);
    const { schedule, params } = await scheduleOf(c, plan.planId);
    const theirs = await thief.orderAccount();
    const copy = startCalls({ params, epoch: 0n, wallet: thief.address, account: theirs, sellToken: USDC.address, allow: maxUint256 });
    expect((await thief.send(COW.accounts.address, throughAccount(copy))).status).toBe('success');
    await w.until('the copy', async () => (await w.sql`SELECT 1 FROM schedules WHERE plan = ${plan.planId}`).length === 2);
    await w.chain.goTo(plan.firstAt - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt);
    expect((await thief.send(poll(schedule).to, poll(schedule).data)).status).toBe('success');
    expect(await c.units(USDC, await c.orderAccount())).toBe(usdc(100));

    const before = await thief.units(USDC);
    expect(await w.call('POST', `/v1/plans/${plan.planId}/stop`, {})).toMatchObject({ status: 400 });
    const { steps } = await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address });
    expect(steps.map((s: { data: string }) => s.data).join('')).not.toContain(thief.address.slice(2).toLowerCase());
    await c.do(steps);
    await c.do((await w.ok('POST', `/v1/wallets/${c.address}/withdrawal`, {})).steps);
    expect(await c.units(USDC)).toBe(usdc(1_000));
    expect(await thief.units(USDC)).toBe(before);
    await c.untilPlan(plan.planId, 'stopped', (p) => p.state === 'stopped');
  });

  it('cannot lock the customer out by naming their order account in orders of their own', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 2 });
    await c.untilPlan(plan.planId, 'the order', () => true);
    const params: PlanParams = { handler: w.chain.repeatOrder, salt: toHex(99n, { size: 32 }), staticInput: '0x' };
    const register = encodeFunctionData({
      abi: parseAbi([
        'struct Schedule { address handler; uint96 authEpoch; address funder; address owner; bytes32 salt; bytes staticInput; }',
        'function register(Schedule schedule) returns (bytes32)',
      ]),
      functionName: 'register',
      args: [{ ...params, authEpoch: 0n, funder: thief.address, owner: await c.orderAccount() }],
    });
    // Asked while that block is not counted yet, and only once: asking again would hide that a stranger can hold the customer up.
    await w.whileNothingIsCounted(async () => {
      expect((await thief.send(COW.poller.address, register)).status).toBe('success');
      expect(await w.call('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address })).toMatchObject({ status: 200 });
    });
  });

  it('cannot make the customer end a stop by moving its money into the order account', async () => {
    const c = await w.customer({ weth: 3 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800', slippageBps: 300 });
    const other = await c.repeat({ sellToken: WETH.address, buyToken: USDC.address, sellPerPart: '0.1', parts: 2 });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    const account = await c.orderAccount();
    const { schedule } = await scheduleOf(c, stop.planId);
    await w.chain.setPrice(1_790);
    expect((await thief.send(poll(schedule).to, poll(schedule).data)).status).toBe('success');
    await w.chain.setPrice(2_000);
    await c.untilPlan(stop.planId, 'the money to be seen', (p) => p.parts[0]!.funded);

    // Everything our page offers leaves that money alone.
    expect(await w.counted('POST', `/v1/wallets/${c.address}/withdrawal`, {})).toMatchObject({
      status: 409,
      body: { error: { message: expect.stringContaining('Stop it first') } },
    });
    await c.do((await w.ok('POST', `/v1/plans/${other.planId}/stop`, { wallet: c.address })).steps);
    expect(await c.units(WETH, account)).toBe(eth(1));
    await c.untilPlan(stop.planId, 'the stop goes on', (p) => p.state === 'active' && p.note === null);
    expect((await c.view()).balances[1]).toMatchObject({ allowedForPlans: '0', neededForPlans: '0' });

    w.cow.solving = true;
    await w.chain.setPrice(1_790);
    const done = await c.untilPlan(stop.planId, 'the sale', (p) => !!p.parts[0]!.fill);
    expect(done.parts).toMatchObject([{ state: 'filled', fill: { sold: '1' } }]);
    expect(await c.units(WETH)).toBe(eth(2));
  });

  it('is told when the money of an order was taken away by hand', async () => {
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1800', slippageBps: 300 });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    const { schedule } = await scheduleOf(c, stop.planId);
    await w.chain.setPrice(1_790);
    await thief.send(poll(schedule).to, poll(schedule).data);
    await w.chain.setPrice(2_000);
    await c.do([
      {
        label: '',
        to: COW.accounts.address,
        data: throughAccount([transferCall(WETH.address, { to: c.address, units: eth(1) })]),
        value: '0',
        onlyIf: null,
      },
    ]);
    const seen = await c.untilPlan(stop.planId, 'the warning', (p) => p.note !== null);
    expect(seen).toMatchObject({ state: 'active', note: expect.stringContaining('cannot trade') });
    await c.do((await w.ok('POST', `/v1/plans/${stop.planId}/stop`, { wallet: c.address })).steps);
    expect(await c.units(WETH)).toBe(eth(2));
  });

  it('cannot stop or change somebody’s order', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 3 });
    await c.untilPlan(plan.planId, 'the order', () => true);
    const { steps } = await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address });
    // The steps are public, but they are worth nothing in another wallet.
    expect((await thief.send(steps[0].to, steps[0].data)).status).toBe('reverted');
    expect((await c.view()).plans[0]).toMatchObject({ state: 'active' });
    const order = await c.order({ sellAmount: '100', atLeast: '0.0525', validForSeconds: DAY });
    const { typedData, onChain } = await w.ok('POST', `/v1/orders/${order.uid}/cancellation`);
    expect((await thief.send(onChain.to, onChain.data)).status).toBe('reverted');
    expect(await w.call('POST', `/v1/orders/${order.uid}/cancel`, { signature: await thief.sign(typedData) })).toMatchObject({
      status: 400,
      body: { error: { code: 'onchain_desk.signature_invalid' } },
    });
  });
});

describe('approvals', () => {
  it('add up when orders follow each other faster than we count them', async () => {
    const c = await w.customer();
    const first = await c.draftRepeat({ parts: 2, sellPerPart: '10' });
    await c.do(first.steps);
    expect(await w.call('POST', `/v1/wallets/${c.address}/withdrawal`, {})).toMatchObject({
      status: 409,
      body: { error: { code: 'onchain_desk.still_counting' } },
    });
    await c.repeat({ parts: 2, sellPerPart: '7' });
    const stop = await c.stop({ sellAmount: '1' });
    await c.untilPlan(stop.planId, 'the last one', () => true);
    expect((await c.view()).balances).toMatchObject([
      { allowedForPlans: '34', neededForPlans: '34' },
      { allowedForPlans: '1', neededForPlans: '1' },
    ]);
    await c.do((await w.ok('POST', `/v1/plans/${first.planId}/stop`, { wallet: c.address })).steps);
    expect((await c.view()).balances[0]).toMatchObject({ allowedForPlans: '14' });
  });

  it('that another app gave without a limit are used, and never lowered', async () => {
    const c = await w.customer();
    const all = 2n ** 256n - 1n;
    await c.do([
      { label: '', to: USDC.address, data: approve(USDC.address, COW.poller.address, all).callData, value: '0', onlyIf: null },
      {
        label: '',
        to: COW.accounts.address,
        data: throughAccount([approve(USDC.address, COW.vaultRelayer.address, all)]),
        value: '0',
        onlyIf: null,
      },
    ]);
    const plan = await c.repeat({ parts: 2 });
    expect(plan.steps).toHaveLength(1);
    const { steps } = await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address });
    expect(steps).toHaveLength(1);
    await c.do(steps);
    await c.untilPlan(plan.planId, 'stopped', (p) => p.state === 'stopped');
  });
});

describe('our own page and server gone bad', () => {
  it('a repeated order that pays somebody else is worth nothing, even when the customer sends it', async () => {
    const c = await w.customer();
    const account = await c.orderAccount();
    const firstAt = (await w.chain.now()) + 120;
    const params: PlanParams = {
      handler: w.chain.repeatOrder,
      salt: toHex(1n, { size: 32 }),
      staticInput: encodeRepeat({
        sellToken: USDC.address,
        buyToken: WETH.address,
        receiver: thief.address,
        sellPerPart: usdc(100),
        leastPerPart: 0n,
        parts: 3,
        firstAt,
        every: DAY,
        openFor: HOUR,
        toleranceBps: 100,
        appData: toHex(0n, { size: 32 }),
      }),
    };
    const calls = startCalls({ params, epoch: 0n, wallet: c.address, account, sellToken: USDC.address, allow: maxUint256 });
    await c.do([
      { label: '', to: USDC.address, data: approve(USDC.address, COW.poller.address, usdc(300)).callData, value: '0', onlyIf: null },
      { label: '', to: COW.accounts.address, data: throughAccount(calls), value: '0', onlyIf: null },
    ]);
    await w.chain.goTo(firstAt);
    await expect(
      w.chain.client.readContract({
        address: COW.composable.address,
        abi: COMPOSABLE_ABI,
        functionName: 'getTradeableOrderWithSignature',
        args: [account, params, '0x', []],
      }),
    ).rejects.toThrow(/receiver/);
    const schedule = scheduleId({ funder: c.address, handler: params.handler, account, salt: params.salt });
    expect((await thief.send(poll(schedule).to, poll(schedule).data)).status).toBe('reverted');
    expect(await c.units(USDC)).toBe(usdc(1_000));
  });

  it('a price that Chainlink has not renewed in time stops the part', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 1, firstAt: (await w.chain.now()) + 3 * HOUR });
    await w.chain.goTo(plan.firstAt);
    await w.chain.setMarket(3_000);
    const account = await c.orderAccount();
    await c.untilPlan(plan.planId, 'the order', () => true);
    const { schedule } = await scheduleOf(c, plan.planId);
    expect((await thief.send(poll(schedule).to, poll(schedule).data)).status).toBe('reverted');
    expect(w.cow.heldFor(account)).toEqual([]);
    expect(await c.units(USDC)).toBe(usdc(1_000));
  });
});

describe('what the server refuses to take', () => {
  const refused = (status: number, code: string) => ({ status, body: { error: { code: `onchain_desk.${code}` } } });

  it('orders that are not ours, not signed by their owner, far from the market, or cannot be paid', async () => {
    const c = await w.customer();
    const draft = await c.draft({ sellAmount: '100', atLeast: '0.049' });
    const submit = async (change: Partial<typeof draft.order>, by: Customer = c) => {
      const order = { ...draft.order, ...change };
      return w.call('POST', '/v1/orders', {
        wallet: c.address,
        order,
        signature: await by.sign({ ...draft.typedData, message: { ...order } }),
      });
    };
    expect(await submit({})).toMatchObject(refused(409, 'not_approved'));
    await c.do(draft.steps);
    expect(await submit({}, thief)).toMatchObject(refused(400, 'signature_invalid'));
    expect(await submit({ receiver: thief.address })).toMatchObject(refused(400, 'not_our_order'));
    expect(await submit({ appData: toHex(1n, { size: 32 }) })).toMatchObject(refused(400, 'not_our_order'));
    expect(await submit({ feeAmount: '1' })).toMatchObject(refused(400, 'not_our_order'));
    expect(await submit({ buyAmount: '1' })).toMatchObject(refused(409, 'price_off_market'));
    expect(await submit({ buyAmount: eth(0.0474).toString() })).toMatchObject(refused(409, 'price_off_market'));
    expect(await submit({ sellAmount: usdc(5_000).toString(), buyAmount: eth(2.5).toString() })).toMatchObject(
      refused(409, 'insufficient_balance'),
    );
    expect(await submit({ validTo: draft.order.validTo + 400 * DAY })).toMatchObject(refused(400, 'validity_refused'));
    expect(await submit({ validTo: 1_000 })).toMatchObject(refused(400, 'validity_refused'));
    expect(await submit({ sellToken: thief.address })).toMatchObject(refused(400, 'token_not_listed'));
    expect(await submit({ sellAmount: '0' })).toMatchObject(refused(400, 'amount_invalid'));
    expect((await c.view()).orders).toEqual([]);
    expect(w.cow.heldFor(c.address)).toEqual([]);
  });

  it('drafts and quotes that make no sense', async () => {
    const c = await w.customer();
    const pair = { wallet: c.address, sellToken: USDC.address, buyToken: WETH.address };
    const quote = (change: object) => w.call('POST', '/v1/quotes', { ...pair, sellAmount: '100', slippageBps: 50, ...change });
    expect(await quote({ sellAmount: '0' })).toMatchObject(refused(400, 'amount_invalid'));
    expect(await quote({ sellAmount: '1.1234567' })).toMatchObject(refused(400, 'amount_invalid'));
    expect(await quote({ sellAmount: '-1' })).toMatchObject(refused(400, 'input_invalid'));
    expect(await quote({ sellAmount: 100 })).toMatchObject(refused(400, 'input_invalid'));
    expect(await quote({ sellAmount: '0.04' })).toMatchObject(refused(409, 'no_route'));
    // The network's 5 cents are more than 5% of this.
    expect(await quote({ sellAmount: '0.5' })).toMatchObject(refused(409, 'price_off_market'));
    expect(await quote({ buyToken: USDC.address })).toMatchObject(refused(400, 'same_token'));
    expect(await quote({ buyToken: c.address })).toMatchObject(refused(400, 'token_not_listed'));
    // An empty market: the quote is honest and terrible.
    await w.chain.setMarket(2_300);
    expect(await quote({})).toMatchObject(refused(409, 'price_off_market'));
    await w.chain.setMarket(2_000);

    // The market has just moved, and that block may not be counted yet: "still counting" is a right answer then, but not the one asked for here.
    const repeat = (change: object, how: 'counted' | 'call' = 'counted') =>
      w[how]('POST', '/v1/plans/repeat', {
        ...pair,
        sellPerPart: '10',
        parts: 2,
        everySeconds: HOUR,
        openForSeconds: HOUR,
        toleranceBps: 100,
        firstAt: null,
        leastPerPart: null,
        ...change,
      });
    for (const change of [
      { toleranceBps: 501 },
      { openForSeconds: HOUR + 1, everySeconds: DAY },
      { openForSeconds: HOUR, everySeconds: 600 },
      { firstAt: 5 },
    ])
      expect(await repeat(change)).toMatchObject(refused(400, 'schedule_invalid'));
    // CoW's own costs come to 0.1%, and our fee stands on top of that.
    expect(await repeat({ toleranceBps: FEE_BPS + 9 })).toMatchObject(refused(400, 'schedule_invalid'));
    expect(await repeat({ after: 1_000_000 }, 'call')).toMatchObject(refused(409, 'still_counting'));
    expect(await repeat({ parts: 1_001 })).toMatchObject(refused(400, 'input_invalid'));
    const stop = {
      wallet: c.address,
      sellToken: WETH.address,
      buyToken: USDC.address,
      sellAmount: '1',
      slippageBps: 300,
      validForSeconds: DAY,
    };
    expect(await w.counted('POST', '/v1/plans/stop', { ...stop, trigger: '2000' })).toMatchObject(refused(400, 'schedule_invalid'));
    expect(await w.counted('POST', '/v1/plans/stop', { ...stop, trigger: '1.8' })).toMatchObject(refused(400, 'schedule_invalid'));
    expect(await w.counted('POST', '/v1/plans/stop', { ...stop, trigger: '0' })).toMatchObject(refused(400, 'schedule_invalid'));
    expect(await w.call('GET', '/v1/wallets/nobody')).toMatchObject(refused(400, 'wallet_invalid'));
    expect(await w.call('GET', '/v1/orders/0x12')).toMatchObject(refused(404, 'order_not_found'));
    expect(await w.counted('POST', '/v1/plans/0x12/stop', { wallet: c.address })).toMatchObject(refused(404, 'plan_not_found'));
  });

  it('an eleventh open order, and a contract as a wallet', async () => {
    const c = await w.customer({ usdc: 5_000 });
    const sent = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const draft = await c.draft({ sellAmount: String(100 + i), atLeast: '0.09', validForSeconds: DAY });
        return { wallet: c.address, order: draft.order, signature: await c.sign(draft.typedData) };
      }),
    );
    await c.do([
      {
        label: '',
        to: USDC.address,
        data: approve(USDC.address, COW.vaultRelayer.address, usdc(5_000)).callData,
        value: '0',
        onlyIf: null,
      },
    ]);
    const answers = await Promise.all(sent.map((order) => w.call('POST', '/v1/orders', order)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(10);
    expect(answers.filter((a) => a.status !== 200)).toMatchObject([refused(409, 'too_many_orders'), refused(409, 'too_many_orders')]);
    const asContract = { sellToken: USDC.address, buyToken: WETH.address, sellAmount: '1', atLeast: '0.0005', validForSeconds: 600 };
    const draft = () => w.call('POST', '/v1/orders/draft', { ...asContract, wallet: w.chain.market });
    expect(await draft()).toMatchObject(refused(403, 'wallet_not_yours'));
    await w.link(w.chain.market, 'contract');
    expect(await draft()).toMatchObject(refused(400, 'contract_wallet'));
  });
});

describe('orders made elsewhere, to break us', () => {
  it('a billion parts, rubbish and trap feeds break nothing, and nobody else waits for them', async () => {
    const theirs = await thief.orderAccount();
    const now = await w.chain.now();
    const create = (params: PlanParams) => ({
      target: COW.composable.address,
      callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'create', args: [params, true] }),
    });
    const huge = encodeRepeat({
      sellToken: USDC.address,
      buyToken: WETH.address,
      receiver: thief.address,
      sellPerPart: 1n,
      leastPerPart: 0n,
      parts: 1_000_000_000,
      firstAt: now + 1,
      every: 1,
      openFor: 1,
      toleranceBps: 1,
      appData: toHex(0n, { size: 32 }),
    });
    // Thirty orders that are due every second and that CoW will never take: a tenth of a cent, with no app data on file.
    const dust = Array.from({ length: 30 }, (_, i) => ({
      handler: w.chain.repeatOrder,
      salt: toHex(BigInt(100 + i), { size: 32 }),
      staticInput: encodeRepeat({
        sellToken: USDC.address,
        buyToken: WETH.address,
        receiver: thief.address,
        sellPerPart: 1_000n,
        leastPerPart: 0n,
        parts: 1,
        firstAt: now + 1,
        every: HOUR,
        openFor: HOUR,
        toleranceBps: 100,
        appData: toHex(BigInt(i), { size: 32 }),
      }),
    }));
    const registered = dust.map((params) => ({
      target: COW.poller.address,
      callData: encodeFunctionData({
        abi: POLLER_ABI,
        functionName: 'registerFromShed',
        args: [{ ...params, authEpoch: 0n, funder: thief.address, owner: theirs }],
      }),
    }));
    const calls = [
      create({ handler: w.chain.repeatOrder, salt: toHex(1n, { size: 32 }), staticInput: huge }),
      create({ handler: w.chain.repeatOrder, salt: toHex(2n, { size: 32 }), staticInput: '0x1234' }),
      create({ handler: STOP_ORDER, salt: toHex(3n, { size: 32 }), staticInput: '0x' }),
      ...dust.map(create),
      ...registered,
    ];
    await w.chain.client.setBalance({ address: thief.address, value: eth(100) });
    await w.chain.client.impersonateAccount({ address: thief.address });
    const hash = await w.chain.client.sendTransaction({
      account: thief.address,
      to: COW.accounts.address,
      data: throughAccount(calls),
      gas: 25_000_000n,
    });
    expect((await w.chain.client.waitForTransactionReceipt({ hash })).status).toBe('success');

    w.cow.solving = true;
    const c = await w.customer();
    const plan = await c.repeat({ parts: 1 });
    await w.chain.goTo(plan.firstAt);
    await c.untilPlan(plan.planId, 'the honest order', (p) => p.state !== 'active', { seconds: 30 });
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
    const view = await thief.view();
    expect(view.plans.filter((p) => dust.some((d) => planId(d) === p.id))).toHaveLength(30);
    expect(w.cow.heldFor(theirs)).toEqual([]);
  });

  it('twenty orders that CoW will not take now do not hold up the twenty-first', async () => {
    for (let n = 0; n < 4; n++) {
      const c = await w.customer();
      for (let i = 0; i < 5; i++) await c.order({ sellAmount: String(10 + i), atLeast: `0.00${49 + 5 * i}`, validForSeconds: DAY });
      // Then the money is gone.
      await c.do([
        {
          label: '',
          to: USDC.address,
          data: transferCall(USDC.address, { to: thief.address, units: usdc(1_000) }).callData,
          value: '0',
          onlyIf: null,
        },
      ]);
    }
    w.cow.solving = true;
    const c = await w.customer();
    const order = await c.order({ sellAmount: '100', atLeast: '0.049' });
    const done = await c.untilOrder(order.uid, 'filled');
    expect(done.fill).toMatchObject({ sold: '100' });
  });
});
