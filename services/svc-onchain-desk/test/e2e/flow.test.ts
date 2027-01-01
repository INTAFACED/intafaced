import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { getAddress } from 'viem';
import { USDC, WETH } from '../support/local-chain.js';
import { DAY, eth, FEE_BPS, FEE_RECIPIENT, HOUR, usdc, World } from '../support/world.js';

/** Each order from the first click to the last coin, through the real server and CoW's real contracts. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

describe('a swap', () => {
  it('is quoted, approved for the exact amount, signed, filled at the promised minimum or better, and shown', async () => {
    const c = await w.customer();
    const quote = await w.ok('POST', '/v1/quotes', {
      wallet: c.address,
      sellToken: USDC.address,
      buyToken: WETH.address,
      sellAmount: '500',
      slippageBps: 50,
    });
    // 500 USDC at 2000 is 0.25 WETH, less CoW's 0.02%, our own fee and 5 cents for the network.
    expect(quote.marketValue).toBe('0.25');
    expect(Number(quote.expected)).toBeCloseTo(0.25 * (1 - (2 + FEE_BPS) / 10_000) - 0.000025, 6);
    expect(quote.belowMarketBps).toBeGreaterThan(0);
    expect(quote.belowMarketBps).toBeLessThan(FEE_BPS + 18);

    const draft = await c.draft({ sellAmount: '500', atLeast: quote.atLeast });
    expect(draft.steps).toHaveLength(1);
    await c.do(draft.steps);
    const input = { wallet: c.address, order: draft.order, signature: await c.sign(draft.typedData) };
    const first = await w.ok('POST', '/v1/orders', input);
    expect(first).toMatchObject({ uid: draft.uid, kind: 'swap', sellAmount: '500' });
    // Pressed twice: the same order.
    expect(await w.ok('POST', '/v1/orders', input)).toMatchObject({ uid: draft.uid });

    const filled = await c.untilOrder(draft.uid, 'filled');
    expect(filled.fill).toMatchObject({ sold: '500' });
    const got = (await c.units(WETH)) - eth(5);
    expect(got).toBeGreaterThanOrEqual(eth(Number(quote.atLeast)) - 1_000n);
    expect(filled.fill!.bought).toBe((Number(got) / 1e18).toString().slice(0, filled.fill!.bought.length));
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(500)]);
    // Nothing is left that anybody could take.
    expect((await c.view()).balances[0]).toMatchObject({ allowedForOrders: '0', neededForOrders: '0' });
    // Our fee was taken by the solver, for us.
    expect(w.cow.partnerFees.get(getAddress(FEE_RECIPIENT))).toBe((eth(0.25) * BigInt(FEE_BPS)) / 10_000n);
  });
});

describe('a limit order', () => {
  it('waits for its price, survives a restart, and fills when the market comes to it', async () => {
    const c = await w.customer();
    // Wants 0.0525 WETH for 100 USDC: that is 1904.76 for one.
    const order = await c.order({ sellAmount: '100', atLeast: '0.0525', validForSeconds: 7 * DAY });
    expect(order.kind).toBe('limit');
    await c.untilOrder(order.uid, 'open');
    await w.kill();
    await w.start();
    await c.untilOrder(order.uid, 'open');
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
    await w.chain.setPrice(1_880);
    const filled = await c.untilOrder(order.uid, 'filled');
    expect(Number(filled.fill!.bought)).toBeGreaterThanOrEqual(0.0525);
    await w.chain.setPrice(2_000);
  });

  it('is cancelled with a signature, and with a transaction that nobody can be too late for', async () => {
    const c = await w.customer();
    const one = await c.order({ sellAmount: '100', atLeast: '0.0525', validForSeconds: 7 * DAY });
    const two = await c.order({ sellAmount: '200', atLeast: '0.105', validForSeconds: 7 * DAY });
    expect((await c.view()).balances[0]).toMatchObject({ allowedForOrders: '300', neededForOrders: '300' });
    await c.untilOrder(one.uid, 'open');
    await c.untilOrder(two.uid, 'open');

    const { typedData } = await w.ok('POST', `/v1/orders/${one.uid}/cancellation`);
    const asked = await w.ok('POST', `/v1/orders/${one.uid}/cancel`, { signature: await c.sign(typedData) });
    // Nobody may read before CoW has answered either that it can't trade any more.
    expect(asked).toMatchObject({ state: 'cancelling', mayStillTrade: true });
    // CoW dropped it, but only the chain can promise that nobody fills it.
    expect(await c.untilOrder(one.uid, 'cancelled')).toMatchObject({ mayStillTrade: true });
    await c.do([(await w.ok('POST', `/v1/orders/${one.uid}/cancellation`)).onChain]);
    await w.until('the promise', async () => !(await w.ok('GET', `/v1/orders/${one.uid}`)).mayStillTrade);
    const { onChain } = await w.ok('POST', `/v1/orders/${two.uid}/cancellation`);
    await c.do([onChain]);
    await c.untilOrder(two.uid, 'cancelled');

    await w.chain.setPrice(1_500);
    await w.rounds();
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
    expect(await w.call('POST', `/v1/orders/${one.uid}/cancellation`)).toMatchObject({
      status: 409,
      body: { error: { code: 'onchain_desk.order_closed' } },
    });
    await w.chain.setPrice(2_000);
  });

  it('that nobody filled runs out and is shown so', async () => {
    const c = await w.customer();
    const order = await c.order({ sellAmount: '100', atLeast: '0.0525', validForSeconds: 2 * HOUR });
    await c.untilOrder(order.uid, 'open');
    await w.chain.goTo(order.validTo + 1);
    await c.untilOrder(order.uid, 'expired');
    expect((await c.view()).balances[0]).toMatchObject({ neededForOrders: '0' });
    await w.chain.setPrice(2_000);
  });
});

describe('a repeated order', () => {
  // Catches: one press for everything, "all is off", and the wallet goes on buying; or somebody else's orders named or ended.
  it('ends with every other one in a single transaction, and the stop stays; nobody else is told of them', async () => {
    const [c, other] = [await w.customer(), await w.customer()];
    const [mine, theirs] = [c, other].map((x) => w.people.get(x.address.toLowerCase()));
    const acting = async (who = mine) => {
      const { status, body } = await w.call('GET', '/v1/acting', undefined, who);
      expect(status).toBe(200);
      return body;
    };
    const first = await c.repeat({ parts: 2 });
    const second = await c.repeat({ parts: 3 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1500' });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    const before = await acting();
    expect(before).toMatchObject({ isOff: false, wallets: [{ wallet: c.address, stays: [{ id: stop.planId, why: 'protects' }] }] });
    expect(before.wallets[0].runs.map((r: { id: string }) => r.id).sort()).toEqual([first.planId, second.planId].sort());
    expect(await acting(theirs)).toMatchObject({ isOff: true, wallets: [{ wallet: other.address }] });
    const end = `/v1/wallets/${c.address}/acting/end`;
    expect(await w.call('POST', end, {}, theirs)).toMatchObject({ status: 403, body: { code: 'onchain_desk.wallet_not_yours' } });

    const { steps, tidy } = await w.ok('POST', end, {});
    expect([steps.length, tidy.length]).toEqual([1, 1]);
    await c.do(steps);
    const off = await w.until('the wallet to be off', async () => {
      const now = await acting();
      return now.isOff && now;
    });
    expect(off.wallets).toMatchObject([{ runs: [], stays: [{ id: stop.planId }], settled: false }]);
    await w.chain.goTo(first.firstAt + 60);
    await w.rounds();
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
    expect(await c.untilPlan(stop.planId, 'the stop', () => true)).toMatchObject({ state: 'active' });
  });

  it('takes each part out of the wallet only when it trades, at the price of its own day', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 3 });
    expect(plan.terms.sells).toBe('300');
    expect(plan.steps).toHaveLength(2);
    // The floor of a quarter guards against a wrong price. Beside a real one it would read like the price.
    expect(plan.steps[1]!.label).toContain("each at Chainlink's price when its turn comes, at most 1% below it, until");
    const before = await c.untilPlan(plan.planId, 'the order', () => true);
    expect(before).toMatchObject({ kind: 'repeat', state: 'active', sellPerPart: '100', toleranceBps: 100, feeBps: FEE_BPS });
    expect(await c.units(USDC)).toBe(usdc(1_000));

    const days = [2_000, 2_500, 1_600];
    for (const [i, price] of days.entries()) {
      await w.chain.goTo(plan.firstAt + i * DAY - 120);
      await w.chain.setPrice(price);
      await w.chain.goTo(plan.firstAt + i * DAY);
      const now = await c.untilPlan(plan.planId, `part ${i + 1}`, (p) => !!p.parts[i]!.fill);
      expect(Number(now.parts[i]!.fill!.bought)).toBeGreaterThanOrEqual((100 / price) * 0.99);
      expect(await c.units(USDC)).toBe(usdc(1_000 - 100 * (i + 1)));
      if (i < 2) expect((await c.view()).balances[0]).toMatchObject({ neededForPlans: String(300 - 100 * (i + 1)) });
    }
    const after = await c.untilPlan(plan.planId, 'the end', (p) => p.state !== 'active');
    expect(after.parts.map((p) => p.state)).toEqual(['filled', 'filled', 'filled']);
    const view = await c.view();
    expect(view.balances[0]).toMatchObject({ wallet: '700', account: '0', allowedForPlans: '0', neededForPlans: '0' });
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100), usdc(100), usdc(100)]);
    expect((await w.moved(WETH, { to: c.address })).length).toBe(4);
    await w.chain.setPrice(2_000);
  });

  it('misses a part when the market is worse than the guard, and goes on with the next', async () => {
    const c = await w.customer();
    const plan = await c.repeat({ parts: 2, everySeconds: 2 * HOUR });
    // Chainlink says 2000, but the market asks for 3% more.
    await w.chain.setPrice(2_000, 2_060);
    await w.chain.goTo(plan.firstAt);
    await w.until('the part to be with CoW', async () => w.cow.heldFor(await c.orderAccount()).length > 0);
    await w.chain.goTo(plan.firstAt + HOUR + 60);
    await c.untilPlan(plan.planId, 'the missed part', (p) => p.parts[0]!.state === 'missed');
    expect(await c.units(USDC)).toBe(usdc(1_000));
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt + 2 * HOUR);
    const after = await c.untilPlan(plan.planId, 'the second part', (p) => p.state !== 'active');
    expect(after.parts.map((p) => p.state)).toEqual(['missed', 'filled']);
    // The money for the missed part never left, and may still be taken. Stopping offers to lower that.
    const { steps } = await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address });
    await c.do(steps);
    expect((await c.view()).balances[0]).toMatchObject({ allowedForPlans: '0' });
  });

  it('that could not be paid for one part is on time for the next', async () => {
    const c = await w.customer({ usdc: 50 });
    const plan = await c.repeat({ parts: 3, everySeconds: 600, openForSeconds: 600 });
    await w.chain.goTo(plan.firstAt);
    // Refused again and again, for want of money.
    await w.until('several refusals', async () => {
      await w.chain.goTo((await w.chain.now()) + 20);
      return (await w.chain.now()) > plan.firstAt + 590;
    });
    await w.chain.give(c.address, USDC.address, usdc(200));
    await w.chain.goTo(plan.firstAt + 600);
    const after = await c.untilPlan(plan.planId, 'the second part', (p) => p.partsFilled === 1);
    expect(after.parts.map((p) => p.state)).toEqual(['missed', 'filled', 'upcoming']);
  });

  it('is stopped for good by its owner', async () => {
    const c = await w.customer();
    const keep = await c.repeat({ parts: 2, sellPerPart: '50' });
    const plan = await c.repeat({ parts: 4 });
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt);
    await c.untilPlan(plan.planId, 'the first part', (p) => p.parts[0]!.state === 'filled');
    await c.untilPlan(keep.planId, 'the other order', (p) => p.parts[0]!.state === 'filled');
    const { steps } = await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address });
    await c.do(steps);
    const stopped = await c.untilPlan(plan.planId, 'stopped', (p) => p.state === 'stopped');
    expect(stopped.parts.map((p) => p.state)).toEqual(['filled']);
    expect((await c.view()).balances[0]).toMatchObject({ allowedForPlans: '50', neededForPlans: '50' });

    await w.chain.goTo(plan.firstAt + DAY - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt + DAY);
    await c.untilPlan(keep.planId, 'the other order goes on', (p) => p.state !== 'active');
    expect(await c.units(USDC)).toBe(usdc(1_000 - 100 - 2 * 50));
  });
});

describe('a stop', () => {
  it('sleeps until Chainlink falls to the trigger, then sells everything once', async () => {
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1.5', trigger: '1800' });
    expect(stop.terms.atLeast).toBe('2619');
    await c.untilPlan(stop.planId, 'the stop', (p) => p.kind === 'stop' && p.state === 'active' && p.trigger === '1800');
    await w.chain.setPrice(1_801);
    await w.rounds();
    expect(await c.units(WETH)).toBe(eth(2));
    await w.chain.setPrice(1_795);
    const done = await c.untilPlan(stop.planId, 'the sale', (p) => !!p.parts[0]!.fill);
    expect(done.parts).toMatchObject([{ state: 'filled', fill: { sold: '1.5' } }]);
    expect(await c.units(WETH)).toBe(eth(0.5));
    expect(await c.units(USDC)).toBeGreaterThan(usdc(2_619));
    await w.chain.setPrice(1_700);
    await w.rounds();
    expect(await w.moved(WETH, { from: c.address })).toHaveLength(1);
    await w.chain.setPrice(2_000);
  });
});
