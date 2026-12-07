// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, journeyState, stepState, toUnits } from './stack.mjs';
import { keyHolder, makeKey, withKey } from './developer.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, venueBalance, venueForThisFile, venueRecord } from './venue.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { venueStatus } from './venue-reads.mjs';
import { ageRecord } from './test-age.mjs';

// J-copy-bots-otc-19 #6 on the venue model (docs/roadmap/journeys.json): a developer drives a recurring buy with the API.
// One test per step, titled "J-copy-bots-otc-19 #<n>". J-copy-bots-otc-19.pw.mjs keeps #1 to #5 and #7 (the grid, DCA and
// algo APIs on today's desk); this file holds #6, because a recurring buy trades only on the person's own venue account,
// so svc-trade's user-venue door is on for this file, and with it on every new grid would be a venue grid.
// The start: a verified TEST account with a passkey makes a live trade key; a TEST wallet holds TEST USDC on its own
// account at the stack's TEST venue simulator and approved our TEST builder fee there. The basket is one TEST spot market
// of this file's own, where this file's TEST maker rests asks at 10 and bids at 9.9, so a run's buy fills at 10. A run
// comes due through svc-trade's TEST age door (the rule's next run moved a day earlier), as a day going by would. The
// stack's TEST top-up cap (TRADE_RECURRING_TOPUP_CAP, tooling/profiles/test-owner-values/trade.json) is 100 USDC.
const J = 'J-copy-bots-otc-19';
const run = journeyState(`${J}-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const DAY = 86_400_000;
const MAKER = 'jrv-maker';
const TOPUP_CAP = '100';
const RULES = '/api/trade/trpc/bots.recurring';

test.describe.configure({ mode: 'default' });
test.use({ actionTimeout: 15_000 });

const earlier = stepState(run, J);
const state = (key) => earlier(key)[key];

const call = (method, path, body) => withKey(state('key'), { method, path, body });
const said = (res) => JSON.stringify(res.body).slice(0, 300);

// The file's rules are ended once its steps are done, so no run of theirs comes due in a later file.
test.afterAll(async () => {
  test.setTimeout(120_000);
  if (!run.read()?.key) return;
  const list = await call('GET', '/api/v1/recurring');
  if (list.status !== 200) return;
  for (const rule of list.body) {
    if (rule.status === 'terminated') continue;
    const ended = await call('POST', `/api/v1/recurring/${rule.id}/stop`);
    expect(ended.status, said(ended)).toBe(200);
  }
});
// Declared after the end above, so the door is still on when the file's rules are ended (hooks run in declared order).
venueForThisFile(test);

/** This file's maker rests a side of the market: `side` buy at 9.9 or sell at 10, 1000 of the base. */
const rest = (symbol, side) =>
  otherTraderRun(MAKER, {
    kind: 'place_order',
    symbol,
    side,
    type: 'limit',
    amount: '1000',
    price: side === 'buy' ? '9.9' : '10',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${MAKER}:${symbol}:${side}:start`,
    builderFee: null,
  });

/** The rule read back by API. */
async function rule(id) {
  const res = await call('GET', `/api/v1/recurring/${id}`);
  expect(res.status, said(res)).toBe(200);
  return res.body;
}

/** The rule's runs read back by API until `n` of them have run. */
async function runsUntil(id, n) {
  let runs = [];
  await expect
    .poll(
      async () => {
        const res = await call('GET', `/api/v1/recurring/${id}/runs`);
        expect(res.status, said(res)).toBe(200);
        runs = res.body;
        return runs.filter((r) => r.outcome !== 'pending').length;
      },
      { timeout: 30_000 },
    )
    .toBe(n);
  return runs;
}

/** What the TEST venue itself records for the person's account: balances, resting orders and every fill. */
async function onVenue(owner) {
  const since = new Date(0).toISOString();
  const [balances, open, fills] = await Promise.all([
    venueRecord(owner, '/balances'),
    venueRecord(owner, '/open-orders'),
    venueRecord(owner, '/fills', { since }),
  ]);
  return { balances: balances.value, open: open.value, fills: fills.value };
}

test(`${J} starts on the venue: signed in, a key with trade scopes; a TEST wallet with TEST USDC on its own venue account`, async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, who } = await keyHolder(browser, 'jrv');
  const key = await makeKey(page);
  await page.context().close();
  const walletKey = testWalletKey();
  const wallet = privateKeyToAccount(walletKey);
  const owner = wallet.address.toLowerCase();
  const venue = await venueNow();
  await testDeposit(owner, 'USDC', '100', `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`);
  expect(toUnits((await venueBalance(owner, 'USDC')).free)).toBe(toUnits('100'));
  // Ending a rule sells what it bought on the venue, and every sell carries our builder fee: the wallet approves it
  // once on its own account, signed on the venue itself (setup: the step starts from an account that trades there).
  const { builder } = await venueStatus(who);
  expect(builder, 'the stack publishes our TEST builder fee').toBeTruthy();
  await signedOnVenue(venue, wallet, { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps });
  const market = await ownSpotMarket(J, 'JRV', 'A');
  const maker = otherTraderKey(MAKER).address.toLowerCase();
  await testDeposit(maker, market.base, '5000', `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`);
  await testDeposit(maker, 'USDC', '50000', `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`);
  await rest(market.symbol, 'sell');
  await rest(market.symbol, 'buy');
  run.reset({ who, key, walletKey, owner, symbol: market.symbol });
});

test(`${J} #6 creates a recurring buy rule twice with one key and tops up past the cap: one rule; the top-up is refused with the cap code; runs list in order`, async () => {
  test.setTimeout(240_000);
  const owner = state('owner');
  const body = {
    clientId: `${J}-6-${Date.now().toString(36)}`,
    owner,
    basket: [{ symbol: state('symbol'), weightPct: '100' }],
    amount: '10',
    frequency: 'daily',
    maxInvestment: '30',
  };
  const a = await call('POST', '/api/v1/recurring', body);
  // Each call must make or return a rule: two refusals would otherwise compare equal.
  expect(a.status, `UNBUILT: no public recurring buy API; answered ${said(a)}`).toBe(200);
  const id = a.body.id;
  expect(id, 'the rule has an id').toBeTruthy();
  expect(a.body).toMatchObject({ status: 'signing', clientRequestId: body.clientId, amount: '10', maxInvestment: '30' });
  // One rule: the same key again answers the same rule, and the person's list holds it once.
  const b = await call('POST', '/api/v1/recurring', body);
  expect(b.status, said(b)).toBe(200);
  expect(b.body.id).toBe(id);
  const list = await call('GET', '/api/v1/recurring');
  expect(list.status, said(list)).toBe(200);
  expect(list.body.filter((r) => r.clientRequestId === body.clientId).map((r) => r.id)).toEqual([id]);
  // The same key with another body is refused, and still one rule.
  const other = await call('POST', '/api/v1/recurring', { ...body, amount: '11' });
  expect(other.status, said(other)).toBe(409);
  expect(other.body.intafacedCode).toBe('trade.recurring_request_conflict');

  // No key can grant authority over the venue account: the key's rule waits for the person, and is never asked to sign.
  expect([a.body.status, a.body.next]).toEqual(['signing', null]);
  expect(a.body.approve).toMatch(/your own signed-in session/);

  // The person approves the recurring-buy agent permission with their wallet in their own signed-in session, as Manage
  // does (setup for the runs: the step's words start from the rule being made); its first run buys at once.
  const web = await api(state('who'));
  const read = await web.get(`${RULES}.get?input=${encodeURIComponent(JSON.stringify({ ruleId: id }))}`);
  expect(read.status, JSON.stringify(read.body).slice(0, 300)).toBe(200);
  const next = read.body.result.data.next;
  const t = next.typedData;
  const wallet = privateKeyToAccount(state('walletKey'));
  const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  const signed = await web.post(`${RULES}.submitPermission`, {
    ruleId: id,
    actionKey: next.actionKey,
    signature: { digest: next.digest, signature, signedBy: owner },
  });
  expect(signed.status, JSON.stringify(signed.body).slice(0, 300)).toBe(200);
  await expect.poll(async () => (await rule(id)).status).toBe('active');
  await runsUntil(id, 1);
  // A day goes by: the second run.
  await ageRecord('trade', 'recurring-buy', id, DAY);
  const runs = await runsUntil(id, 2);
  // Runs list in order, each with its status: run 0, then run 1, each bought 1 at 10 under its own key.
  expect(runs.map((r) => [r.run, r.outcome, r.amount, r.spent])).toEqual([
    [0, 'bought', '10', '10'],
    [1, 'bought', '10', '10'],
  ]);
  expect(Date.parse(runs[0].at)).toBeLessThan(Date.parse(runs[1].at));
  expect(runs.map((r) => r.orders.map((o) => [o.orderKey, o.status, o.filled]))).toEqual([
    [[`recurring:${id}:0:${state('symbol')}`, 'filled', '1']],
    [[`recurring:${id}:1:${state('symbol')}`, 'filled', '1']],
  ]);
  expect(toUnits((await venueBalance(owner, 'USDC')).free)).toBe(toUnits('80'));

  // A top-up adds to what the rule may invest, under its own key: 30 becomes 50, once, however often it is sent.
  const topUp = { clientId: `${body.clientId}-t1`, amount: '20' };
  const up = await call('POST', `/api/v1/recurring/${id}/top-up`, topUp);
  expect(up.status, said(up)).toBe(200);
  expect(up.body.maxInvestment).toBe('50');
  const upAgain = await call('POST', `/api/v1/recurring/${id}/top-up`, topUp);
  expect(upAgain.status, said(upAgain)).toBe(200);
  expect(upAgain.body.maxInvestment).toBe('50');

  // A top-up past the owner's cap is refused with the cap code, naming the cap; nothing changes and nothing is sent.
  const before = await onVenue(owner);
  const past = await call('POST', `/api/v1/recurring/${id}/top-up`, { clientId: `${body.clientId}-t2`, amount: '51' });
  expect(past.status, said(past)).toBe(400);
  expect(past.body.intafacedCode, said(past)).toBe('trade.recurring_topup_cap');
  expect(past.body.data).toEqual({ cap: TOPUP_CAP, maxInvestment: '50', asset: 'USDC' });
  const after = await rule(id);
  expect([after.status, after.maxInvestment, after.slots.length]).toEqual(['active', '50', 2]);
  expect(await onVenue(owner)).toEqual(before);
});
