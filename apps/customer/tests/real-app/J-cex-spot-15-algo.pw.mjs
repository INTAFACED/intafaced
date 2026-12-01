// World: book, market, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, journeyState, toUnits } from './stack.mjs';
import { keyHolder, makeKey, withKey } from './developer.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { ledgerView } from './venue-door.mjs';
import { ownSpotMarket } from './own-market.mjs';
import {
  otherTraderKey,
  otherTraderRun,
  signPrepared,
  testDeposit,
  testVenue,
  venueAccount,
  venueForThisFile,
  venueRecord,
} from './venue.mjs';

// J-cex-spot-15 #6 on the launch desk, in the running app (docs/roadmap/journeys.json): a developer's bot places an algo
// order through the algo order API (/api/v1/algo/orders) on the person's own venue account, amends it, cancels it and
// queries it, and every answer carries one of the states /developers/order-types documents. The venue runs no TWAP that
// waits for a trigger or can be amended, so our engine holds the schedule and would send each slice as an ordinary order
// signed under the person's agent permission (svc-trade src/venue/venue-algo.ts). The start is made once, as TEST setup: a
// verified TEST account with a live Trade key, this run's TEST wallet with TEST 1000 USDC on its own venue account, the
// file's own TEST market with one TEST print on it, and the agent permission the wallet signed for our engine's spot-order
// key. From then on every call goes straight to Edge with the key. The order is a TWAP whose trigger sits at twice the
// last trade, so it waits and sends nothing: no venue order, no lock, and nothing on our ledger. Every figure is TEST.
const J = 'J-cex-spot-15';
const RUN = process.env.JOURNEY_RUN_ID ?? 'local';
const run = journeyState(`${J}-algo-${RUN}`);
/** The states the algo order API answers, in the order the developer page lists them (SP-conditional-algo-04). */
const DOCUMENTED = ['live', 'effective', 'partially_effective', 'canceled', 'order_failed'];
const MAKER = 'cs15g-maker';
const TAKER = 'cs15g-taker';
/** The TEST print the trigger is set against. */
const LAST = '100';

test.describe.configure({ mode: 'default' });
test.use({ actionTimeout: 15_000 });
venueForThisFile(test);

const traderOwner = (name) => otherTraderKey(name).address.toLowerCase();

/** One TEST trade between the two other TEST traders on the file's own market: the venue's last trade there. */
async function printAt(symbol, price) {
  const order = (name, side, timeInForce) =>
    otherTraderRun(name, {
      kind: 'place_order',
      symbol,
      side,
      type: 'limit',
      amount: '0.1',
      price,
      timeInForce,
      reduceOnly: false,
      clientOrderKey: `order:${traderOwner(name)}:cs15g-${randomBytes(4).toString('hex')}`,
      builderFee: null,
    });
  expect(await order(MAKER, 'sell', 'GTC'), 'the TEST maker rests').toMatchObject({ accepted: true });
  expect((await order(TAKER, 'buy', 'IOC')).order.status, 'the TEST print traded').toBe('filled');
}

/**
 * TEST setup, not a journey step (the journey's Starts): a verified passkey account and one live Trade key, the run's TEST
 * wallet with TEST USDC on its own venue account (the TEST venue's deposit control), the file's own TEST market with one
 * print at 100, and the agent permission: the wallet approves our engine's spot-order key on the venue, through the
 * person's signed-in session (an API key can never approve an agent).
 */
test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().key) return;
  test.setTimeout(300_000);
  const { page, who } = await keyHolder(browser, 'cs15g');
  try {
    const key = await makeKey(page, { name: 'algo-bot' });
    expect(key).toBeTruthy();
    const walletKey = testWalletKey();
    const wallet = privateKeyToAccount(walletKey);
    const owner = wallet.address.toLowerCase();
    expect(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const market = await ownSpotMarket(J, 'JSG', 'A');
    for (const [name, asset] of [
      [MAKER, market.base],
      [TAKER, 'USDC'],
    ]) {
      const funded = await testVenue('/test/deposit', {
        account: await venueAccount(traderOwner(name)),
        asset,
        amount: asset === 'USDC' ? '1000' : '10',
        depositRef: `seed:${name}:${market.symbol}:${asset}`,
      });
      expect(funded.status, JSON.stringify(funded.body)).toBe(200);
    }
    await printAt(market.symbol, LAST);
    const person = await api(who);
    const prepared = await person.post('/api/v1/venue/spot-agent/prepare', { owner });
    expect(prepared.status, JSON.stringify(prepared.body).slice(0, 300)).toBe(200);
    const approved = await person.post('/api/v1/venue/submit', {
      actionKey: prepared.body.actionKey,
      signature: await signPrepared(wallet, prepared.body.prepared),
    });
    expect(approved.status, JSON.stringify(approved.body).slice(0, 300)).toBe(200);
    expect(approved.body.outcome).toMatchObject({ definite: true, accepted: true });
    run.reset({ who, key, walletKey, market });
  } finally {
    await page.context().close();
  }
});

function state() {
  const s = run.read();
  if (!s.key || !s.walletKey || !s.market) throw new Error(`${J}'s TEST setup made no key, wallet and market, so there is no bot`);
  return { ...s, owner: privateKeyToAccount(s.walletKey).address.toLowerCase() };
}

const said = (res) => JSON.stringify(res.body).slice(0, 300);

test(`${J} #6 places an algo order through the algo API: created, amended, cancelled and queried with documented states`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const s = state();
  const call = (method, path, body) => withKey(s.key, { method, path, body });
  const agent = (await (await api(s.who)).get(`/api/v1/venue/spot-agent?owner=${s.owner}`)).body;
  expect(agent, 'the TEST setup approved the spot-order key').toMatchObject({ approved: true, agentName: 'spot-orders' });
  const balancesBefore = (await venueRecord(s.owner, '/balances')).value;
  const ledgerBefore = await ledgerView(s.who);
  // A buy whose trigger is twice the last trade on the file's own market: it waits, sending nothing, for as long as this
  // step runs. Its limit sits 1% over the trigger.
  const last = (await venueRecord(s.owner, '/trades', { symbol: s.market.symbol, limit: 1 })).value;
  const trigger = (toUnits(LAST) * 2n) / toUnits('1');
  const body = {
    owner: s.owner,
    kind: 'twap',
    symbol: s.market.symbol,
    side: 'buy',
    totalQty: '3',
    durationMs: 3_600_000,
    sliceIntervalMs: 600_000,
    triggerPrice: String(trigger),
    limitPrice: String((trigger * 101n) / 100n),
    clientAlgoId: `${J}-6-${Date.now().toString(36)}`,
  };

  // Created: the order, held by our engine under the agent permission, waiting for its trigger, state live.
  const made = await call('POST', '/api/v1/algo/orders', body);
  expect(made.status, said(made)).toBe(200);
  const id = made.body.id;
  try {
    expect(made.body).toMatchObject({
      kind: 'twap',
      side: 'buy',
      symbol: s.market.symbol,
      owner: s.owner,
      totalQty: '3',
      triggerPrice: body.triggerPrice,
      triggerSource: 'last',
      awaitingTrigger: true,
      childrenEmitted: 0,
      filledQty: '0',
      status: 'active',
      state: 'live',
      restsOn: 'engine',
      agentPermission: { agentAddress: agent.agentAddress },
    });
    // The same client algo id again answers the same order: one order, not two.
    const again = await call('POST', '/api/v1/algo/orders', body);
    expect(again.status, said(again)).toBe(200);
    expect(again.body.id).toBe(id);

    // Amended: the quantity down, then the trigger moved while it waits. A larger quantity is refused by name and
    // changes nothing.
    const lower = await call('PATCH', `/api/v1/algo/orders/${id}`, { totalQty: '2' });
    expect(lower.status, said(lower)).toBe(200);
    expect(lower.body).toMatchObject({ id, totalQty: '2', state: 'live', awaitingTrigger: true });
    const up = await call('PATCH', `/api/v1/algo/orders/${id}`, { totalQty: '4' });
    expect(up.status, said(up)).toBe(400);
    expect(up.body.intafacedCode).toBe('trade.amend_qty_up');
    const moved = String(trigger - 1n);
    const retrigger = await call('PATCH', `/api/v1/algo/orders/${id}`, { triggerPrice: moved });
    expect(retrigger.status, said(retrigger)).toBe(200);
    expect(retrigger.body).toMatchObject({ id, triggerPrice: moved, totalQty: '2', state: 'live' });

    // Queried: the order as amended, still waiting, nothing sent or filled.
    const read = await call('GET', `/api/v1/algo/orders/${id}`);
    expect(read.status, said(read)).toBe(200);
    expect(read.body).toMatchObject({
      id,
      totalQty: '2',
      triggerPrice: moved,
      awaitingTrigger: true,
      childrenEmitted: 0,
      filledQty: '0',
      status: 'active',
      state: 'live',
    });

    // Cancelled: the answer and the read both say canceled; an amend after it is refused by state.
    const cancelled = await call('DELETE', `/api/v1/algo/orders/${id}`);
    expect(cancelled.status, said(cancelled)).toBe(200);
    expect(cancelled.body).toMatchObject({ id, status: 'cancelled', state: 'canceled' });
    const after = await call('GET', `/api/v1/algo/orders/${id}`);
    expect(after.status, said(after)).toBe(200);
    expect(after.body).toMatchObject({ id, status: 'cancelled', state: 'canceled', childrenEmitted: 0 });
    const late = await call('PATCH', `/api/v1/algo/orders/${id}`, { totalQty: '1' });
    expect(late.status, said(late)).toBe(409);
    expect(late.body.intafacedCode).toBe('trade.algo_bad_state');

    // The order never traded: no order on the venue account, the venue's balances as they were, the last trade where it
    // was, and nothing on our ledger.
    expect((await venueRecord(s.owner, '/open-orders')).value.filter((o) => o.symbol === s.market.symbol)).toEqual([]);
    expect((await venueRecord(s.owner, '/balances')).value).toEqual(balancesBefore);
    expect((await venueRecord(s.owner, '/trades', { symbol: s.market.symbol, limit: 1 })).value).toEqual(last);
    expect(await ledgerView(s.who)).toEqual(ledgerBefore);

    // Documented states: the developer page lists the states the API answers, each with what it means, and every state
    // this order passed through is one of them.
    await page.goto('/developers');
    await page.getByRole('main').getByRole('link', { name: 'Order types', exact: true }).click();
    await expect(page).toHaveURL(/\/developers\/order-types$/);
    const states = page.getByTestId('algo-order-states');
    await expect(states.getByRole('heading', { name: 'Algo orders', exact: true })).toBeVisible();
    const rows = states.locator('tbody tr');
    await expect(rows).toHaveCount(DOCUMENTED.length);
    expect(await rows.evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-state')))).toEqual(DOCUMENTED);
    for (const seen of [made.body.state, lower.body.state, read.body.state, cancelled.body.state]) expect(DOCUMENTED).toContain(seen);
    await expect(states.locator('tr[data-state="live"]')).toContainText('Running, paused or waiting for its trigger price.');
    await expect(states.locator('tr[data-state="canceled"]')).toContainText('Cancelled: no new slices are placed.');
    await expect(states).toContainText('trade.amend_qty_up');
    await states.scrollIntoViewIfNeeded();
    await stepPicture();
  } finally {
    // Pass or fail, no schedule is left waiting; a second cancel of a cancelled order changes nothing.
    await call('DELETE', `/api/v1/algo/orders/${id}`).catch(() => {});
  }
});
