import { createServer, type Server } from 'node:http';
import { sleep } from '@intafaced/contracts/sleep';
import { NETWORK, type OrderView } from '@intafaced/onchain-desk-contract';
import { wayHome } from '@intafaced/onchain-desk-contract/signed';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { usdc, World } from '../support/world.js';
import { localAccount, LOOK_MS, startAnvil, USDC, WETH } from '../support/local-chain.js';

/** The network behaves badly, the settings are wrong, or somebody asks too much. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterAll(() => w?.stop());
// A test that fails halfway must not leave its server or its prices to the next one.
afterEach(async () => {
  for (const server of w.processes) await w.kill(server);
  w.cow.solving = true;
  await w.chain.setPrice(2_000);
});

describe('the chain replaces blocks', () => {
  it('forgets a trade that is gone, shows the order as open again, and counts the second trade once', async () => {
    await w.start();
    const c = await w.customer();
    w.cow.solving = false;
    const order = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: 3_600 });
    await c.untilOrder(order.uid, 'open');
    await w.chain.client.mine({ blocks: 3 });
    await w.until('the server to be up to date', async () => BigInt((await w.ok('GET', '/v1/desk')).countedTo) > 3n);
    const before = await w.chain.client.snapshot();
    const held = w.cow.heldFor(c.address)[0]!;
    await w.cow.fill(held);
    await c.untilOrder(order.uid, 'filled');

    await w.chain.client.revert({ id: before });
    // Other blocks in their place, one second later, so that they have other hashes.
    await w.chain.client.setNextBlockTimestamp({ timestamp: BigInt((await w.chain.now()) + 5) });
    await w.chain.client.mine({ blocks: 12 });
    await w.until('the trade to be forgotten', async () => (await w.ok('GET', `/v1/orders/${order.uid}`)).state === 'open');
    expect(await w.moved(USDC, { from: c.address })).toEqual([]);

    held.status = 'open';
    w.cow.solving = true;
    const again = await c.untilOrder(order.uid, 'filled');
    expect(again.fill).toMatchObject({ sold: '100' });
    expect(await w.sql`SELECT count(*)::int AS n FROM fills WHERE uid = ${order.uid}`).toMatchObject([{ n: 1 }]);
    await w.kill();
  });
});

describe('a node that leaves a trade out', () => {
  let proxy: Server;
  let hide = false;
  let gone = false;
  let unanswered = 0;
  let still = false;
  let url = '';
  beforeAll(async () => {
    proxy = createServer((req, res) => {
      void (async () => {
        let body = '';
        for await (const chunk of req) body += String(chunk);
        if (gone) {
          unanswered++;
          return void res.writeHead(500).end();
        }
        const answer = await fetch(w.chain.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
        // Many small questions come as one list.
        const all = (await answer.json()) as { result?: unknown } | { result?: unknown }[];
        const json = Array.isArray(all) ? all[0]! : all;
        if (still && body.includes('eth_getBlockByNumber') && body.includes('latest'))
          json.result = { ...(json.result as object), timestamp: `0x${(Math.floor(Date.now() / 1000) - 1_000).toString(16)}` };
        if (hide && body.includes('eth_getLogs'))
          for (const one of Array.isArray(all) ? all : [all]) if (Array.isArray(one.result)) one.result = [];
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(all));
      })().catch(() => res.writeHead(500).end());
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (typeof address === 'object' && address) url = `http://127.0.0.1:${address.port}`;
  });
  afterAll(() => {
    proxy.closeAllConnections();
    proxy.close();
  });

  it('does not make a filled order look as if it ran out', async () => {
    await w.start({ env: { ONCHAIN_DESK_RPC_URL: url } });
    const c = await w.customer();
    w.cow.solving = false;
    const order = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: 600 });
    await c.untilOrder(order.uid, 'open');
    hide = true;
    await w.cow.fill(w.cow.heldFor(c.address)[0]!);
    // Long enough that the blocks are no longer read again.
    await w.chain.client.mine({ blocks: 30 });
    await w.until(
      'the server to pass it',
      async () => BigInt((await w.ok('GET', '/v1/desk')).countedTo) > (await w.chain.client.getBlockNumber()) - 3n,
    );
    await w.chain.goTo(order.validTo + 10);
    await w.rounds();
    expect((await w.ok('GET', `/v1/orders/${order.uid}`)).state).not.toBe('expired');
    hide = false;
    await w.sql`UPDATE signed_orders SET next_try_at = now() WHERE uid = ${order.uid}`;
    // The chain says at once that it traded. The amounts come when what was left out has been read.
    const filled = await w.until('the amounts of the trade', async () => {
      const now = await w.ok<OrderView>('GET', `/v1/orders/${order.uid}`);
      return now.fill !== null && now;
    });
    expect(filled).toMatchObject({ state: 'filled', fill: { sold: '100' } });
    expect(await w.moved(USDC, { from: c.address })).toEqual([usdc(100)]);
    w.cow.solving = true;
    await w.kill();
  });

  // Catches: a second one of the same weekly buy, because the block with the first one was called empty on the word of a node that had left it out.
  it('holds up the next order until somebody shows the whole block, and a complete one holds up nobody', async () => {
    await w.start({ env: { ONCHAIN_DESK_RPC_URL: url } });
    const c = await w.customer();
    const terms = { sellPerPart: '100', parts: 2 };
    const first = await c.draftRepeat(terms);
    hide = true;
    await c.do(first.steps);
    const placed = Number((await w.chain.client.getBlock()).number);
    await w.chain.client.mine({ blocks: 5 });
    await w.until('the server to pass it', async () => BigInt((await w.ok('GET', '/v1/desk')).countedTo) > placed, { mine: false });
    const view = await c.view();
    expect(view.plans).toEqual([]);
    expect(view.countedTo).toBeLessThan(placed);
    await expect(c.draftRepeat(terms)).rejects.toThrow(/still_counting/);
    hide = false;
    await w.sql`UPDATE doubtful_blocks SET next_ask_at = now()`;
    await w.until('the order', async () => (await c.view()).plans.some((p) => p.id === first.planId), { mine: false });
    expect((await c.view()).countedTo).toBeGreaterThan(placed);
    expect(await w.sql`SELECT 1 FROM doubtful_blocks`).toHaveLength(0);
    expect((await c.draftRepeat(terms)).planId).not.toBe(first.planId);
    await w.kill();
  });

  it('that stands still gets no order made, and what it shows is marked as old', async () => {
    await w.start({ env: { ONCHAIN_DESK_RPC_URL: url } });
    const c = await w.customer();
    await w.until('the page to be up to date', async () => !(await c.view()).late, { mine: false });
    still = true;
    const body = { wallet: c.address, sellToken: USDC.address, buyToken: WETH.address, sellAmount: '100' };
    const refused = { status: 503, body: { error: { code: 'onchain_desk.chain_unavailable' } } };
    expect(await w.call('POST', '/v1/quotes', { ...body, slippageBps: 50 })).toMatchObject(refused);
    expect(await w.call('POST', '/v1/orders/draft', { ...body, atLeast: '0.049', validForSeconds: 600 })).toMatchObject(refused);
    expect(await w.call('POST', `/v1/wallets/${c.address}/withdrawal`, {})).toMatchObject(refused);
    expect(await c.view()).toMatchObject({ late: true });
    still = false;
    await w.kill();
  });

  it('that does not answer the very first questions: the server waits for it and does not end', async () => {
    gone = true;
    unanswered = 0;
    const starting = w.start({ env: { ONCHAIN_DESK_RPC_URL: url } });
    // Its own library asks each question three times before it gives up.
    for (let left = 1_200; unanswered < 5 && left > 0; left--) await sleep(LOOK_MS / 2);
    gone = false;
    await starting;
    expect(w.server.output).toContain('they are asked again');
    const c = await w.customer();
    await w.until('the page', async () => !(await c.view()).late);
    await w.kill();
  });

  it('that goes away: a customer who has orders still gets the page, and how to end them without us', async () => {
    await w.start({ env: { ONCHAIN_DESK_RPC_URL: url } });
    const c = await w.customer({ weth: 2 });
    const stop = await c.stop({ sellAmount: '1', trigger: '1500' });
    await c.untilPlan(stop.planId, 'the stop', () => true);
    gone = true;
    const view = await c.view();
    expect(view).toMatchObject({ late: true, balances: [], plans: [{ id: stop.planId, state: 'active' }] });
    expect(view.withoutUs).toEqual(wayHome(c.address, [stop.planId]));
    gone = false;
    await w.until('the balances', async () => (await c.view()).balances.length === 2);
    await w.kill();
  });

  it('that fails is not named to strangers: its address often holds a key', async () => {
    await w.start({ env: { ONCHAIN_DESK_RPC_URL: `${url}/v2/SECRET-KEY` } });
    const c = await w.customer();
    gone = true;
    const body = { wallet: c.address, sellToken: USDC.address, buyToken: WETH.address, sellAmount: '100', slippageBps: 50 };
    for (const [method, path, send] of [
      ['POST', '/v1/quotes', body],
      ['GET', `/v1/wallets/${c.address}`, undefined],
    ] as const) {
      const answer = await w.call(method, path, send);
      expect(answer).toMatchObject({ status: 503, body: { error: { code: 'onchain_desk.chain_unavailable' } } });
      expect(JSON.stringify(answer.body)).not.toContain('SECRET');
    }
    expect(w.server.output).not.toContain('SECRET');
    gone = false;
    await w.kill();
  });
});

describe('a node that leaves the trade of a stop out', () => {
  it('does not make the customer sell a second time', async () => {
    await w.start();
    const c = await w.customer({ weth: 2 });
    w.cow.solving = false;
    const stop = await c.stop({ sellAmount: '1', trigger: '1800' });
    await w.chain.setPrice(1_790);
    const account = await c.orderAccount();
    const held = await w.until('the order at CoW', async () => w.cow.heldFor(account)[0]);
    await w.cow.fill(held);
    const done = await c.untilPlan(stop.planId, 'the sale', (p) => !!p.parts[0]!.fill);
    expect(done.parts).toMatchObject([{ state: 'filled', fill: { sold: '1' } }]);
    // As if the node had left the trade out, but not the fetching of the money. Not before its block is so far back that we no longer read
    // it a second time: until then we would find the trade by ourselves.
    await w.chain.client.mine({ blocks: 30 });
    await w.until('everything to be counted', async () => !(await c.view()).late, { mine: false });
    await w.sql`DELETE FROM fills WHERE owner = ${account.toLowerCase()}`;
    const [plan] = (await c.view()).plans;
    expect(plan).toMatchObject({ state: 'settling', canStop: true, parts: [{ state: 'filled', fill: null }] });
  });
});

describe('somebody who asks too much', () => {
  it('is told to wait, and others are not', async () => {
    await w.start({ env: { ONCHAIN_DESK_REQUESTS_PER_MINUTE: '3', ONCHAIN_DESK_REQUESTS_PER_MINUTE_IN_ALL: '1000' } });
    const c = await w.customer();
    const body = {
      wallet: c.address,
      sellToken: USDC.address,
      buyToken: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
      sellAmount: '100',
      slippageBps: 50,
    };
    const answers = [];
    for (let i = 0; i < 8; i++) answers.push(await w.call('POST', '/v1/quotes', body));
    expect(answers.filter((a) => a.status === 429).length).toBeGreaterThanOrEqual(2);
    // Reading and stopping stay possible.
    expect((await w.call('GET', `/v1/wallets/${c.address}`)).status).toBe(200);
    await w.kill();
  });
});

describe('wrong settings', () => {
  const starts = (env: Record<string, string>) =>
    w.start({ env }).then(
      () => 'it started',
      (err: Error) => err.message,
    );
  it.each([
    [{ ONCHAIN_DESK_FEE_BPS: '' }, 'onchain_desk.fee_unset'],
    [{ ONCHAIN_DESK_FEE_RECIPIENT: '' }, 'onchain_desk.fee_unset'],
    [{ ONCHAIN_DESK_FEE_RECIPIENT: localAccount(7).address }, 'onchain_desk.fee_unknown'],
    [{ ONCHAIN_DESK_MAX_OFF_MARKET_BPS: '' }, 'onchain_desk.price_limit_unset'],
    [{ IDENTITY_URL: '' }, 'onchain_desk.identity_unset'],
    [{ ONCHAIN_DESK_ORDER_BOOK_URL: 'https://api.cow.fi/mainnet' }, 'onchain_desk.order_book_refused'],
    [{ ONCHAIN_DESK_ORDER_BOOK_URL: 'https://api.cow.fi.example/sepolia' }, 'onchain_desk.order_book_refused'],
    [{ ONCHAIN_DESK_OLD_REPEAT_ORDERS: '0x000000000000000000000000000000000000dEaD' }, 'onchain_desk.repeat_order_missing'],
    [{ APP_ENV: 'dev', ONCHAIN_DESK_STOP_AT: 'order.stored' }, 'onchain_desk.stop_point_refused'],
  ])('%j: refuses with %s', async (env, code) => {
    expect(await starts(env as Record<string, string>)).toContain(code);
  });

  it('a first start without a start block', async () => {
    await w.sql`DELETE FROM scan_cursor`;
    expect(await starts({ ONCHAIN_DESK_START_BLOCK: '' })).toContain('onchain_desk.start_block_unset');
  });

  it('another chain, and CoW contracts that are not the ones we checked', async () => {
    const other = await startAnvil(1);
    try {
      expect(await starts({ ONCHAIN_DESK_RPC_URL: other.url })).toContain('onchain_desk.wrong_chain');
    } finally {
      await other.stop();
    }
    const address = '0xd8088f0d57dB91AC6404FB3a9723A890100a6bB3';
    const code = (await w.chain.client.getCode({ address }))!;
    await w.chain.client.setCode({ address, bytecode: `${code}00` });
    expect(await starts({})).toContain('onchain_desk.contract_changed');
    await w.chain.client.setCode({ address, bytecode: code });
  });

  // Catches: a desk that offers a repeated order or a stop by a contract which doesn't stand there.
  it('without our contracts, repeated orders and stops are refused and the rest works', async () => {
    const address = NETWORK.ours.repeatOrder;
    const code = (await w.chain.client.getCode({ address }))!;
    await w.chain.client.setCode({ address, bytecode: '0x' });
    await w.start({ env: { ONCHAIN_DESK_FEE_BPS: '0', ONCHAIN_DESK_FEE_RECIPIENT: '' } });
    await w.chain.client.setCode({ address, bytecode: code });
    expect((await w.ok('GET', '/v1/desk')).contracts).toMatchObject({ repeatOrder: null, stopOrder: null });
    const c = await w.customer({ weth: 1, usdc: 100 });
    expect(await c.stop({ sellAmount: '1', trigger: '1800' }).catch((err: Error) => err.message)).toContain(
      'onchain_desk.stop_unavailable',
    );
    expect(await c.draftRepeat().catch((err: Error) => err.message)).toContain('onchain_desk.repeat_unavailable');
    const order = await c.order({ sellAmount: '100', atLeast: '0.049' });
    await c.untilOrder(order.uid, 'filled');
    expect(w.cow.heldFor(c.address)[0]).toMatchObject({ partnerBps: 0, partner: null });
    await w.kill();
  });
});
