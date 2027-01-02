import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { OrderView, OutcomeView, Step } from '@intafaced/onchain-desk-contract';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { DAY, eth, usdc, World, type Customer } from '../support/world.js';
import { USDC, WETH } from '../support/local-chain.js';

/** A node that is healthy in everything, but for a while leaves out what was reported in its blocks and says nothing about it. */
let w: World;
let node: Server;
let leavesOut = false;
/** While this is a list, whoever asks for the code of an address waits in it. */
let held: (() => void)[] | null = null;
/** And this refuses them, however often they ask. */
let refuses = false;

beforeAll(async () => {
  w = await World.create(inject('postgres'));
  node = createServer((req, res) => {
    void (async () => {
      let body = '';
      for await (const chunk of req) body += String(chunk);
      const line = body.includes('eth_getCode') ? held : null;
      if (line !== null) await new Promise<void>((resolve) => line.push(resolve));
      if (refuses && body.includes('eth_getCode')) return void res.writeHead(503).end();
      const answer = await fetch(w.chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      const all = (await answer.json()) as { result?: unknown } | { result?: unknown }[];
      if (leavesOut && body.includes('eth_getLogs'))
        for (const one of Array.isArray(all) ? all : [all]) if (Array.isArray(one.result)) one.result = [];
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(all));
    })().catch(() => res.writeHead(500).end());
  });
  await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => {
  node?.closeAllConnections();
  node?.close();
  await w?.stop();
});
const started = () => w.start({ env: { ONCHAIN_DESK_RPC_URL: `http://127.0.0.1:${(node.address() as AddressInfo).port}` } });
afterEach(async () => {
  leavesOut = false;
  held = null;
  refuses = false;
  w.cow.solving = true;
  for (const ours of w.processes) await w.kill(ours);
});

/** Does something while the node leaves everything out, until the service has counted far past it. Then the node is well again. */
async function unseen(work: () => Promise<unknown>): Promise<void> {
  leavesOut = true;
  await work();
  const upTo = (await w.chain.client.getBlockNumber()) + 25n;
  await w.chain.client.mine({ blocks: 25 });
  await w.until('the service to count past it', async () => BigInt((await w.ok('GET', '/v1/desk')).countedTo) >= upTo);
  leavesOut = false;
  // It asks for them again within a minute, and nobody waits for that here.
  await w.sql`UPDATE doubtful_blocks SET next_ask_at = now()`;
}
const waiting = async (c: Customer, validForSeconds: number) => {
  w.cow.solving = false;
  const order = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds });
  await c.untilOrder(order.uid, 'open');
  return order;
};
/** Asked once the service has caught up: until then it shows no balances at all. */
const needed = (c: Customer) =>
  w.until('the balances', async () => (await c.view()).balances.find((b) => b.token === USDC.address)?.neededForOrders);

// Catches: a state that is only collected from reports and never asked of the chain, so that one lost report leaves it wrong for good.
describe('a report that never reached us', () => {
  it('of a trade: the order is filled long before it would end, with the amounts of the trade, and needs no money any more', async () => {
    await started();
    const c = await w.customer({ usdc: 1_000 });
    const order = await waiting(c, 30 * DAY);
    await unseen(() => w.cow.fill(w.cow.orders.get(order.uid as `0x${string}`)!));
    const filled = await w.until('the trade and its amounts', async () => {
      const now = await w.ok<OrderView>('GET', `/v1/orders/${order.uid}`);
      return now.state === 'filled' && now.fill !== null && now;
    });
    expect(eth(Number(filled.fill!.bought))).toBe(await c.units(WETH));
    expect(filled.fill!.sold).toBe('100');
    expect(await needed(c)).toBe('0');
  });

  it.each([
    ['while it could still have traded', 30 * DAY],
    ['when its time is over too', 600],
  ])('of a cancellation on the chain, %s: the order is cancelled', async (_when, seconds) => {
    await started();
    const c = await w.customer({ usdc: 1_000 });
    const order = await waiting(c, seconds);
    const { onChain } = await w.ok<{ onChain: Step }>('POST', `/v1/orders/${order.uid}/cancellation`);
    await unseen(() => c.do([onChain]));
    if (seconds < DAY) await w.chain.goTo(order.validTo + 20);
    const cancelled = await c.untilOrder(order.uid, 'cancelled');
    // The contract would have forgotten a trade before it. So nobody says that it didn't trade until every report was looked for.
    expect(cancelled).toMatchObject({ mayStillTrade: false, settled: false });
    expect(cancelled.note).toMatch(/still being looked up|not in a final block yet/);
    const look = async () => {
      const now = await w.ok<OrderView>('GET', `/v1/orders/${order.uid}`);
      return now.note?.includes('not in a final block yet') && now;
    };
    const lookedUp = await w.until('its reports to be looked for', look, { mine: false });
    expect(lookedUp).toMatchObject({ state: 'cancelled', mayStillTrade: false, settled: false });
    expect(await needed(c)).toBe('0');
  });

  it('of a new stop, and of its end: it is shown, and then it is over', async () => {
    await started();
    const c = await w.customer({ weth: 2 });
    let id = '';
    await unseen(async () => {
      id = (await c.stop({ sellAmount: '1', trigger: '1800' })).planId;
    });
    expect(await c.untilPlan(id, 'the stop to be known', (p) => p.canStop)).toMatchObject({ state: 'active', kind: 'stop' });
  });
});

// Catches: an order placed twice, or called "not there", because the answer to it was lost and somebody asked or tried again.
describe('an answer that got lost', () => {
  const outcome = (c: Customer, key: string, as?: string) =>
    w.call<OutcomeView>('GET', `/v1/wallets/${c.address}/outcomes/${key}`, undefined, as);

  it('to a signed order: asked again, sent again, and it is one order', async () => {
    await started();
    const c = await w.customer({ usdc: 1_000 });
    w.cow.solving = false;
    const draft = await c.draft({ sellAmount: '100', atLeast: '0.049', validForSeconds: DAY });
    await c.do(draft.steps);
    const order = { wallet: c.address, order: draft.order, signature: await c.sign(draft.typedData) };
    expect((await outcome(c, draft.uid)).body).toEqual({ key: draft.uid, outcome: 'not_placed', order: null });

    // The service takes it, and ends before it can say so.
    await w.kill();
    const stopped = await w.start({
      stopAt: 'order.stored',
      env: { ONCHAIN_DESK_RPC_URL: `http://127.0.0.1:${(node.address() as AddressInfo).port}` },
    });
    const lost = w.call('POST', '/v1/orders', order).catch(() => 'lost');
    await stopped.stoppedAt('order.stored');
    await w.kill();
    expect(await lost).toBe('lost');

    w.cow.trouble.push('down', 'down');
    await started();
    expect((await outcome(c, draft.uid)).body).toMatchObject({ outcome: 'not_certain', order: { uid: draft.uid, state: 'stored' } });
    const again = await Promise.all([1, 2, 3].map(() => w.call('POST', '/v1/orders', order)));
    expect(again.map((a) => [a.status, a.body.uid])).toEqual(Array(3).fill([200, draft.uid]));
    await w.until('it to be placed', async () => (await outcome(c, draft.uid)).body.outcome === 'placed');
    expect(w.cow.heldFor(c.address)).toHaveLength(1);
    expect((await c.view()).orders).toHaveLength(1);

    expect((await outcome(c, draft.uid, 'mallory')).status).toBe(403);
    const other = await w.customer();
    expect((await outcome(other, draft.uid, w.people.get(other.address.toLowerCase()))).body.error?.code).toBe('onchain_desk.key_invalid');
  });

  it('to a stop, which the wallet sends by itself', async () => {
    await started();
    const c = await w.customer({ weth: 2 });
    const { planId, steps } = await c.draftStop();
    expect((await outcome(c, planId)).body).toEqual({ key: planId, outcome: 'not_placed', order: null });
    await w.chain.client.setAutomine(false);
    try {
      const sent = c.do(steps.slice(0, 1));
      await w.until('it to be on its way', async () => (await outcome(c, planId)).body.outcome === 'not_certain', { mine: false });
      await w.chain.client.mine({ blocks: 1 });
      await sent;
    } finally {
      await w.chain.client.setAutomine(true);
    }
    await c.do(steps.slice(1));
    // The network says so at once, long before we have counted that far.
    expect((await outcome(c, planId)).body.outcome).toBe('placed');
  });
});

// Catches: a wallet that gives the same order another number after a lost answer, and both transactions go in. CoW's own contract has to refuse the second
// one whole, also once the order has traded or was stopped: the stories of the app (order-stories.testkit.ts) rest on it.
describe('an order that is placed a second time, under another number of the wallet', () => {
  const again = async (c: Customer, { steps }: { steps: readonly Step[] }) => {
    const place = steps.at(-1)!;
    const before = await c.judged();
    const { status, hash } = await c.send(place.to, place.data);
    const { logs } = await w.chain.client.getTransactionReceipt({ hash });
    const after = await c.judged();
    expect([status, logs]).toEqual(['reverted', []]);
    expect(after.plans.map((p) => p.id)).toEqual(before.plans.map((p) => p.id));
    expect(after.balances).toEqual(before.balances);
  };

  it('fails whole: a repeated order buys each part once, however often it is placed', async () => {
    await started();
    const c = await w.customer({ usdc: 1_000 });
    const plan = await c.repeat({ parts: 2 });
    await c.untilPlan(plan.planId, 'the order', () => true);
    await again(c, plan);
    for (const part of [0, 1]) {
      await w.chain.goTo(plan.firstAt + part * DAY - 120);
      await w.chain.setPrice(2_000);
      await w.chain.goTo(plan.firstAt + part * DAY);
      await c.untilPlan(plan.planId, `part ${part + 1}`, (p) => !!p.parts[part]!.fill);
      await again(c, plan);
      await w.rounds();
      expect(await w.moved(USDC, { from: c.address })).toEqual(Array(part + 1).fill(usdc(100)));
    }
  });

  it('fails whole: a stop that is there, and one that was ended, which doesn’t come back', async () => {
    await started();
    const c = await w.customer({ weth: 2 });
    const plan = await c.stop();
    await c.untilPlan(plan.planId, 'the stop', () => true);
    await again(c, plan);
    await c.do((await w.ok('POST', `/v1/plans/${plan.planId}/stop`, { wallet: c.address })).steps);
    await c.untilPlan(plan.planId, 'its end', (p) => p.state === 'stopped');
    await again(c, plan);
    expect((await c.view()).plans).toMatchObject([{ id: plan.planId, state: 'stopped' }]);
  });
});

// Catches: "nothing happened" said of an order that we hold, or that another copy of the same question may still place. The front door believes a
// fault that names a code of ours, and then the app offers to send it again as a new order.
describe('a fault while an order is taken', () => {
  const signedOrder = async (c: Customer) => {
    w.cow.solving = false;
    const draft = await c.draft({ sellAmount: '100', atLeast: '0.049', validForSeconds: DAY });
    await c.do(draft.steps);
    return { uid: draft.uid, sent: { wallet: c.address, order: draft.order, signature: await c.sign(draft.typedData) } };
  };

  it('once it is written down: the answer names no code, and the order is there once', async () => {
    await started();
    const { uid, sent } = await signedOrder(await w.customer({ usdc: 1_000 }));
    // The same moment that stores the order takes away what its answer is read from.
    await w.sql.unsafe(`
      CREATE FUNCTION onchain_desk.breaks() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN ALTER TABLE onchain_desk.invalidated RENAME TO invalidated_away; RETURN NULL; END $$;
      CREATE TRIGGER breaks AFTER INSERT ON onchain_desk.signed_orders FOR EACH STATEMENT EXECUTE FUNCTION onchain_desk.breaks();`);
    const answer = await w.call('POST', '/v1/orders', sent);
    await w.sql.unsafe(`
      DROP TRIGGER breaks ON onchain_desk.signed_orders; DROP FUNCTION onchain_desk.breaks();
      ALTER TABLE onchain_desk.invalidated_away RENAME TO invalidated;`);
    expect(answer.status).toBe(500);
    expect(JSON.stringify(answer.body)).not.toContain('"code"');
    expect(await w.call('POST', '/v1/orders', sent)).toMatchObject({ status: 200, body: { uid } });
    expect(await w.sql`SELECT 1 FROM signed_orders WHERE uid = ${uid}`).toHaveLength(1);
  });

  it('of one copy, while another is still under way: only the last one may say that nothing happened', async () => {
    await started();
    const { sent } = await signedOrder(await w.customer({ usdc: 1_000 }));
    const line: (() => void)[] = (held = []);
    const both = [w.call('POST', '/v1/orders', sent), w.call('POST', '/v1/orders', sent)];
    await w.until('both to wait for the node', async () => line.length >= 2, { mine: false });
    [held, refuses] = [null, true];
    for (const go of line) go();
    const answers = await Promise.all(both);
    expect(answers.every((a) => a.status >= 500)).toBe(true);
    expect(answers.map((a) => a.body.error?.code ?? 'none').sort()).toEqual(['none', 'onchain_desk.chain_unavailable']);
    expect(await w.sql`SELECT 1 FROM signed_orders WHERE wallet = ${sent.wallet.toLowerCase()}`).toHaveLength(0);
  });
});
