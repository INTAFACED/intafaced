import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { StopPoint } from '../../src/stop-point.js';
import { USDC, WETH } from '../support/local-chain.js';
import { DAY, HOUR, usdc, World } from '../support/world.js';

/**
 * The real server process is killed at a named point and a new one takes over on the same database. Orders are counted at the order
 * book, and money on the chain, never in our own tables.
 */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterAll(() => w?.stop());

const unanswered = () => undefined;
const postsOf = (uid: string) => w.cow.posts.filter((p) => p === uid).length;

/** Runs `work` against a server that stands still at `stopAt`, and kills it there. */
async function killedAt(stopAt: StopPoint, work: () => Promise<unknown>): Promise<void> {
  const doomed = await w.start({ stopAt });
  const asked = work().catch(unanswered);
  const mining = setInterval(() => void w.chain.client.mine({ blocks: 1 }).catch(unanswered), 150);
  try {
    await doomed.stoppedAt(stopAt);
  } finally {
    clearInterval(mining);
  }
  await w.kill(doomed);
  await asked;
}

describe('a signed order, with the server killed at each point', () => {
  it.each<StopPoint>(['order.stored', 'order.sent', 'scan.read', 'scan.written'])('%s: one order at CoW, one trade', async (stopAt) => {
    await w.start();
    const c = await w.customer();
    const { order, typedData, steps, uid } = await c.draft({ sellAmount: '100', atLeast: '0.049' });
    await c.do(steps);
    const input = { wallet: c.address, order, signature: await c.sign(typedData) };
    await w.settled();
    await w.kill();

    await killedAt(stopAt, () => w.ok('POST', '/v1/orders', input));
    if (stopAt === 'order.stored') expect(postsOf(uid)).toBe(0);

    await w.start();
    await c.untilOrder(uid, 'filled');
    // The page may well hand in the same order again.
    await w.ok('POST', '/v1/orders', input);
    await w.chain.client.mine({ blocks: 5 });
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
    expect(await w.moved(WETH, { to: c.address })).toHaveLength(2);
    expect(w.cow.heldFor(c.address)).toHaveLength(1);
    expect((await c.view()).orders).toHaveLength(1);
    await w.kill();
  });
});

describe('a cancellation, with the server killed at each point', () => {
  it.each<StopPoint>(['cancel.stored', 'cancel.sent'])('%s: the order is gone at CoW, and nothing trades', async (stopAt) => {
    await w.start();
    const c = await w.customer();
    const order = await c.order({ sellAmount: '100', atLeast: '0.0525', validForSeconds: 7 * DAY });
    await c.untilOrder(order.uid, 'open');
    const { typedData } = await w.ok('POST', `/v1/orders/${order.uid}/cancellation`);
    const signature = await c.sign(typedData);
    await w.kill();

    await killedAt(stopAt, () => w.ok('POST', `/v1/orders/${order.uid}/cancel`, { signature }));
    await w.start();
    await c.untilOrder(order.uid, 'cancelled');
    expect(w.cow.heldFor(c.address).map((o) => o.status)).toEqual(['cancelled']);
    await w.chain.setMarket(1_500);
    await w.rounds();
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
    await w.chain.setPrice(2_000);
    await w.kill();
  });
});

describe('an order book that answers badly', () => {
  it.each([
    ['lost', 'it took the order, but we were told otherwise'],
    ['down', 'it did nothing'],
    ['odd', 'it said something that is no answer'],
  ] as const)('%s: %s', async (trouble, _what) => {
    await w.start();
    const c = await w.customer();
    w.cow.solving = false;
    const { order, typedData, steps, uid } = await c.draft({ sellAmount: '100', atLeast: '0.049' });
    await c.do(steps);
    w.cow.trouble.push(trouble, 'down', trouble);
    await w.ok('POST', '/v1/orders', { wallet: c.address, order, signature: await c.sign(typedData) });
    await c.untilOrder(uid, 'open');
    expect(w.cow.heldFor(c.address)).toHaveLength(1);
    w.cow.solving = true;
    await c.untilOrder(uid, 'filled');
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
    await w.kill();
  });
});

describe('a repeated order, with the server killed at each point', () => {
  it.each<StopPoint>(['app_data.stored', 'app_data.sent'])('%s: nothing was offered to sign, and starting again works', async (stopAt) => {
    await w.start();
    const c = await w.customer();
    await w.kill();
    await killedAt(stopAt, () => c.draftRepeat());
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);

    await w.start();
    const plan = await c.repeat({ parts: 1 });
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt);
    const after = await c.untilPlan(plan.planId, 'the part', (p) => p.state !== 'active');
    expect(after, JSON.stringify(after)).toMatchObject({ partsFilled: 1 });
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
    await w.kill();
  });

  it.each<StopPoint>(['relay.asked', 'relay.sent', 'scan.read', 'scan.written'])('%s: each part trades once', async (stopAt) => {
    await w.start();
    const c = await w.customer();
    // Far enough away: on a slow PC the test chain's clock runs on while the server starts, and this one must not trade the first part.
    const plan = await c.repeat({ parts: 2, everySeconds: 2 * HOUR, firstAt: (await w.chain.now()) + 1_800 });
    await c.untilPlan(plan.planId, 'the order', () => true);
    await w.kill();
    expect(await w.chain.now(), 'the first part began before the server was killed').toBeLessThan(plan.firstAt);
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt);
    await killedAt(stopAt, async () => undefined);

    await w.start();
    await c.untilPlan(plan.planId, 'the first part', (p) => p.parts[0]!.state === 'filled');
    await w.chain.goTo(plan.firstAt + 2 * HOUR - 120);
    await w.chain.setPrice(2_000);
    await w.chain.goTo(plan.firstAt + 2 * HOUR);
    await c.untilPlan(plan.planId, 'the second part', (p) => p.state !== 'active');
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100), usdc(100)]);
    expect(await c.units(USDC, await c.orderAccount())).toBe(0n);
    await w.kill();
  });
});

describe('without us', () => {
  it('a repeated order and a stop run to the end with our server dead and our database gone, by the relay anybody can run', async () => {
    await w.start();
    const c = await w.customer({ usdc: 1_000, weth: 2 });
    const from = await w.chain.client.getBlockNumber();
    const plan = await c.repeat({ parts: 3 });
    const stop = await c.stop({ sellAmount: '1.5', trigger: '1800' });
    await w.kill();
    await w.sql`DROP SCHEMA onchain_desk CASCADE`;

    const relay = w.relayAlone(from);
    for (let i = 0; i < 3; i++) {
      await w.chain.goTo(plan.firstAt + i * DAY - 120);
      await w.chain.setPrice(2_000);
      await w.chain.goTo(plan.firstAt + i * DAY);
      await w.until(`part ${i + 1}`, async () => (await w.moved(USDC, { from: c.address })).length === i + 1);
      // Killed in the middle and started again: it remembers nothing and needs nothing.
      if (i === 0) {
        await w.kill(relay);
        w.relayAlone(from);
      }
    }
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100), usdc(100), usdc(100)]);
    await w.chain.setPrice(1_790);
    await w.until('the stop', async () => (await w.moved(WETH, { from: c.address })).length === 1);
    expect(stop.planId).toMatch(/^0x/);
    expect(await c.units(WETH, await c.orderAccount())).toBe(0n);
    expect(await c.units(USDC)).toBeGreaterThan(usdc(700 + 2_619));
  });
});
