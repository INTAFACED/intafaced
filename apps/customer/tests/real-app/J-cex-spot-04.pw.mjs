// World: book, gates, restart
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, api, bestPrices, fromUnits, fund, journeyState, restartService, toUnits, tool } from './stack.mjs';
import { awayBid, fundedTrader, held, openDesk, openOrders, placements, previewed } from './desk.mjs';
import { leadVenueAccount } from './copy.mjs';
import { refusalText, twoPerson } from '../../../../tooling/scripts/local-test-gates.mjs';

// J-cex-spot-04, in the running app (docs/roadmap/journeys.json): a person is told in words what a pair allows. One
// test per step, titled "J-cex-spot-04 #<n>", run in order on one TEST account funded with TEST USDT through the real
// ledger. The band and cap are the stack's LOCAL TEST values, set through the operator pair's two-person door
// (`local-test-gates.mjs limits`); the journey reads them from the public market list and never assumes a number.
// Step 6 takes BTC/USDC's band and cap away through the same door, and puts them back after.
// #2, #3, #5, #6 and #7 are venue steps at launch (CUSTODY-DELTA): J-cex-spot-04-venue.pw.mjs alone carries their step
// titles and checks them against the TEST venue's own record. Here they are titled "J-cex-spot-04, part of #<n>,
// checked on today's custodial desk", so today's desk keeps its checks and the journeys verdict still judges them (#8327).
const J = 'J-cex-spot-04';
const SYMBOL = 'BTC/USDT';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const FUNDED = '2000';

test.describe.configure({ mode: 'default' });

function account() {
  const who = run.read().account;
  if (!who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return who;
}

const buyForm = (page) => page.locator('form[data-testid="dk-form"][data-side="buy"]');
const tab = (page, name) => page.locator('[role=tab]', { hasText: new RegExp(`^${name}$`) });

/** The pair's published rules from the public market list. */
async function rulesOf(symbol = SYMBOL) {
  const res = await fetch(`${EDGE}/api/v1/markets?limit=500`, { headers: { origin: ORIGIN } });
  expect(res.status).toBe(200);
  const body = await res.json();
  const market = (Array.isArray(body) ? body : (body.markets ?? body.items ?? [])).find((m) => m.symbol === symbol);
  expect(market, `${symbol} is listed`).toBeTruthy();
  const rules = market.pairRules ?? market.info?.pairRules;
  expect(rules, `${symbol} publishes its rules`).toBeTruthy();
  return rules;
}

/** An amount on the lot that costs at least `cost` at `price`, so it clears the smallest order value. */
function amountFor(price, lot, cost = '10') {
  const one = toUnits('1');
  const step = toUnits(lot);
  const raw = (toUnits(cost) * one) / toUnits(price);
  return fromUnits(((raw + step - 1n) / step) * step);
}

/** "0.1" as the desk writes it: "10%". */
const percent = (fraction) => `${fromUnits(toUnits(fraction) * 100n)}%`;

// The ticket's names for its types and the one reason for each type it does not offer here
// (apps/customer/src/screens/trade/desk/copy.ts; which types each market refuses: order-type-access.ts, the rules svc-trade
// refuses them by: spot/risk.ts assertOutsideOpeningWindow and assertZoneOrder).
const TICKET_TYPES = ['Limit', 'Stop-limit', 'Stop-market', 'OCO', 'Bracket', 'OTO', 'Market'];
const LIMIT_ONLY_REFUSED = ['Stop-limit', 'Stop-market', 'Market'];
const LEAD_REFUSED = ['Stop-market', 'Market'];
const REASON = {
  trailing: 'Not offered: the exchange does not take trailing stops on any market.',
  window: 'This market takes limit orders only until its opening window ends.',
  zone: 'This market is in the higher-risk zone, which takes limit orders only.',
  lead: 'A lead trade needs a price. Turn Lead trade off to use this type.',
  region: 'TEST region, not served at launch',
};

/** The public market list's row for `symbol` (state, opening window, zone), as the desk reads it. */
async function listing(pick) {
  const res = await fetch(`${EDGE}/api/v1/markets?limit=500`, { headers: { origin: ORIGIN } });
  expect(res.status).toBe(200);
  const body = await res.json();
  return (Array.isArray(body) ? body : (body.markets ?? body.items ?? [])).find(pick);
}

const LEAD_THRESHOLD = JSON.parse(
  readFileSync(new URL('../../../../tooling/profiles/test-owner-values/trade.json', import.meta.url), 'utf8'),
).values.TRADE_COPY_LEAD_MIN_VENUE_USDC.value;

/** Canonical approval hash matching svc-trade `leadApprovalPayload` (copy/lead-applications.ts). */
function leadApprovalHash({ applicationId, displayName, minTrackRecordDays }) {
  const payload = JSON.stringify({
    actionType: 'trade.copy_lead_approve',
    applicationId,
    displayName,
    minTrackRecordDays,
  });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

/** Approves `who` as a listed lead through the real application and two-founder approval doors. */
async function approveLead(who, displayName, founders) {
  await leadVenueAccount(who, `js4-lead-${Date.now()}`, LEAD_THRESHOLD);
  const trader = await api(who);
  const applied = await trader.post('/api/trade/trpc/copy.applyToLead', { displayName });
  const applicationId = applied.body?.result?.data?.applicationId;
  expect(applicationId, `applyToLead refused: ${JSON.stringify(applied.body).slice(0, 300)}`).toBeTruthy();

  const { ctx, sessions } = await founders.ops();
  const tokenA = await sessions.a.tradeOpsToken();
  const tokenB = await sessions.b.tradeOpsToken();
  const queue = await ctx.edge.query('trade', 'copy.ops.leadDesk.queue', {}, tokenA);
  let minTrackRecordDays = queue.json?.result?.data?.criteria?.minTrackRecordDays;
  if (typeof minTrackRecordDays !== 'number') {
    const set = await ctx.edge.mutate(
      'trade',
      'copy.ops.leadDesk.setCriteria',
      { minTrackRecordDays: 30, clientRequestId: `js4-criteria-${Date.now()}` },
      tokenA,
    );
    minTrackRecordDays = set.json?.result?.data?.minTrackRecordDays;
    expect(typeof minTrackRecordDays, `setCriteria refused: ${refusalText(set)}`).toBe('number');
  }
  const payloadHash = leadApprovalHash({ applicationId, displayName, minTrackRecordDays });
  const { approvalId, operationId } = await twoPerson(ctx, sessions, {
    actionType: 'trade.copy_lead_approve',
    targetService: 'svc-trade',
    targetId: applicationId,
    expectedVersion: 'pending',
    payloadHash,
    policyVersion: 'trade-copy-lead-v1',
  });
  const proposed = await ctx.edge.mutate('trade', 'copy.ops.leadDesk.propose', { applicationId, approvalId }, tokenA);
  expect(proposed.status, `leadDesk.propose refused: ${refusalText(proposed)}`).toBe(200);
  const approved = await ctx.edge.mutate('trade', 'copy.ops.leadDesk.approve', { applicationId, approvalId, operationId }, tokenB);
  expect(approved.status, `leadDesk.approve refused: ${refusalText(approved)}`).toBe(200);
}

/** The type tabs the ticket offers, and each row of its "not available" menu as [name, reason, disabled]. */
async function typesShown(page) {
  const tabs = await page.locator('[data-testid="dk-order"] [role=tab]').allInnerTexts();
  await page.getByRole('button', { name: 'Other order types (not available)', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const rows = [];
  for (const item of await menu.getByRole('menuitem').all())
    rows.push([
      (await item.getByTestId('dk-type-name').innerText()).trim(),
      (await item.getByTestId('dk-type-reason').innerText()).trim(),
      await item.getAttribute('aria-disabled'),
    ]);
  return { tabs: tabs.map((x) => x.trim()), rows };
}

test(`${J} #1 opens the order-type menu: only the types this market, region and account mode allow are selectable; each other type is listed disabled with its own reason`, async ({
  page,
  stepPicture,
  founders,
}) => {
  test.setTimeout(300_000);
  const who = await fundedTrader(page, 'js4', FUNDED);
  run.reset({ account: who });
  const sent = placements(page);

  // An open market, an ordinary account, a served region: every ticket type is a tab; trailing stop alone is listed, disabled, with its reason.
  const plain = await listing((m) => m.symbol === SYMBOL);
  expect(plain.lifecycle?.state ?? 'OPEN').toBe('OPEN');
  expect(plain.zone ?? null).toBeNull();
  expect(plain.openingWindowEndsAt ?? null).toBeNull();
  await openDesk(page, who);
  await expect(tab(page, 'Limit')).toHaveAttribute('aria-selected', 'true');
  expect(await typesShown(page)).toEqual({ tabs: TICKET_TYPES, rows: [['Trailing stop', REASON.trailing, 'true']] });
  await page.keyboard.press('Escape');

  // A market inside its opening window takes limit orders only: market and both stops leave the tabs and are listed,
  // disabled, each with the window's reason.
  const windowed = await listing(
    (m) => m.spot && !m.paper && m.orderable && m.openingWindowEndsAt && Date.parse(m.openingWindowEndsAt) > Date.now() + 60_000,
  );
  expect(windowed, 'a market inside its opening window').toBeTruthy();
  await openDesk(page, who, windowed.symbol);
  const offWindow = TICKET_TYPES.filter((x) => !LIMIT_ONLY_REFUSED.includes(x));
  expect(await typesShown(page)).toEqual({
    tabs: offWindow,
    rows: [...LIMIT_ONLY_REFUSED.map((name) => [name, REASON.window, 'true']), ['Trailing stop', REASON.trailing, 'true']],
  });
  await page.keyboard.press('Escape');

  // A market in the higher-risk zone: the same three, each with the zone's reason.
  const zoned = await listing((m) => m.spot && !m.paper && m.orderable && m.zone === 'higher_risk');
  expect(zoned, 'a market in the higher-risk zone').toBeTruthy();
  await openDesk(page, who, zoned.symbol);
  expect(await typesShown(page)).toEqual({
    tabs: offWindow,
    rows: [...LIMIT_ONLY_REFUSED.map((name) => [name, REASON.zone, 'true']), ['Trailing stop', REASON.trailing, 'true']],
  });
  // A disabled row picks nothing.
  await page.getByTestId('dk-type-off-market').click({ force: true });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tab(page, 'Limit')).toHaveAttribute('aria-selected', 'true');

  // Account mode and region:
  // 1) Approve the trader as a listed lead (needs the TEST venue door while applying), open the desk with Lead trade on:
  //    Market and Stop-market leave the tabs for the disabled menu with the lead reason; turning Lead trade off restores
  //    all seven tabs.
  // 2) Switch to the TEST region AA (not served for trading): no order type is selectable and every ticket type is listed
  //    disabled with the region's reason.
  try {
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
    await approveLead(who, `TEST ${J} #1 lead ${Date.now()}`, founders);
    // This desk is today's custodial one, which a door-on deployment never opens: the door goes off once applied.
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off' });
    await page.goto('/trade/spot/BTC-USDT?lead=1');
    const leadSwitch = page.getByRole('switch', { name: 'Lead trade', exact: true });
    await expect(leadSwitch).toBeVisible({ timeout: 20_000 });
    await expect(leadSwitch).toBeChecked();
    const offLead = TICKET_TYPES.filter((x) => !LEAD_REFUSED.includes(x));
    expect(await typesShown(page)).toEqual({
      tabs: offLead,
      rows: [...LEAD_REFUSED.map((name) => [name, REASON.lead, 'true']), ['Trailing stop', REASON.trailing, 'true']],
    });
    await stepPicture();
    await page.keyboard.press('Escape');
    await leadSwitch.uncheck();
    await expect(leadSwitch).not.toBeChecked();
    expect(await typesShown(page)).toEqual({ tabs: TICKET_TYPES, rows: [['Trailing stop', REASON.trailing, 'true']] });
    await page.keyboard.press('Escape');

    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off', LOCAL_STACK_TEST_REGION_SERVED: 'off' });
    await restartService('edge', { LOCAL_STACK_TEST_REGION_SERVED: 'off' });
    await page.goto('/trade/spot/BTC-USDT');
    await expect(page.getByTestId('dk-order')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="dk-order"] [role=tab]')).toHaveCount(0, { timeout: 30_000 });
    expect(await typesShown(page)).toEqual({
      tabs: [],
      rows: [...TICKET_TYPES.map((name) => [name, REASON.region, 'true']), ['Trailing stop', REASON.trailing, 'true']],
    });
    await page.getByTestId('dk-type-off-limit').click({ force: true });
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
  } finally {
    await restartService('edge', { LOCAL_STACK_TEST_REGION_SERVED: undefined });
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off', LOCAL_STACK_TEST_REGION_SERVED: undefined });
  }
  await openDesk(page, who);
  await expect(page.locator('[data-testid="dk-order"] [role=tab]')).toHaveCount(TICKET_TYPES.length, { timeout: 30_000 });
  expect(sent).toHaveLength(0);
});

test(`${J}, part of #2, checked on today's custodial desk: reads the pair's rules on the ticket and in the market's Info: tick, lot, minimums, price band, open-order cap`, async ({
  page,
}) => {
  const who = account();
  const rules = await rulesOf();
  expect(rules.protection.collar).not.toBe('not set');
  expect(rules.protection.openOrdersPerMarket).not.toBe('not set');
  await openDesk(page, who);
  const ticket = page.locator('details[data-testid="dk-rules"]');
  await ticket.locator('summary').click();
  const expected = [
    ['Price step', `${rules.tick} USDT`],
    ['Amount step', `${rules.lot} BTC`],
    ['Smallest amount', `${rules.minQty} BTC`],
    ['Smallest order value', 'USDT'],
    ['Price band', `Within ${percent(rules.protection.collar)} of the middle price`],
    ['Open orders', `Up to ${rules.protection.openOrdersPerMarket} on this market`],
  ];
  for (const [name, value] of expected) {
    const row = ticket.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) });
    await expect(row.locator('dd')).toContainText(value);
  }
  await expect(ticket).toContainText(rules.minNotional);
  // The same list in the market's Info tab.
  await page.getByRole('tab', { name: 'Info', exact: true }).click();
  const info = page.getByRole('definition').filter({ hasText: /of the middle price/ });
  await expect(info.first()).toContainText(percent(rules.protection.collar));
  await expect(page.locator('dl[aria-label="Market rules"]').last()).toContainText(`Up to ${rules.protection.openOrdersPerMarket}`);
});

test(`${J}, part of #3, checked on today's custodial desk: types an order below the smallest value, or finer than the lot or tick: refused in words, nothing sent`, async ({
  page,
}) => {
  const who = account();
  const rules = await rulesOf();
  await openDesk(page, who);
  const sent = placements(page);
  const price = await awayBid(95);
  await tab(page, 'Limit').click();
  await buyForm(page).getByRole('textbox', { name: 'Price' }).fill(price);
  await buyForm(page).getByRole('textbox', { name: 'Amount' }).fill(rules.lot);
  await expect(buyForm(page)).toContainText(`The smallest order is ${rules.minNotional} USDT`);
  await expect(buyForm(page).getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
  // Finer digits than the tick or the lot cannot be typed.
  const priceBox = buyForm(page).getByRole('textbox', { name: 'Price' });
  await priceBox.fill('');
  await priceBox.pressSequentially(`${price}.005`);
  await expect(priceBox).toHaveValue(`${price}.00`);
  const amountBox = buyForm(page).getByRole('textbox', { name: 'Amount' });
  await amountBox.fill('');
  await amountBox.pressSequentially(`${rules.lot}5`);
  await expect(amountBox).toHaveValue(rules.lot);
  expect(sent).toHaveLength(0);
});

test(`${J} #4 types a buy price above the band: refused with the band named; choosing to amend moves it to the edge, flagged as adjusted`, async ({
  page,
  stepPicture,
}) => {
  const who = account();
  const rules = await rulesOf();
  const before = held(await (await api(who)).balances(), 'USDT');
  const { ask } = await bestPrices();
  const above = fromUnits(((toUnits(ask) * 3n) / 2n / toUnits('1')) * toUnits('1'));
  await openDesk(page, who);
  const sent = placements(page);
  await tab(page, 'Limit').click();
  const priceBox = buyForm(page).getByRole('textbox', { name: 'Price', exact: true });
  await priceBox.fill(above);
  // Worth twice the smallest order at the typed price, so it still clears the smallest order at the band's edge.
  const amount = amountFor(above, rules.lot, fromUnits(toUnits(rules.minNotional) * 2n));
  await previewed(page, () => buyForm(page).getByRole('textbox', { name: 'Amount', exact: true }).fill(amount));

  // Refused, with the band named.
  const note = buyForm(page).getByTestId('dk-note--bad');
  await expect(note).toContainText('Price is outside the allowed range');
  await expect(note).toContainText(/takes buy prices up to [\d,.]+ and sell prices down to [\d,.]+ right now/);
  await expect(note).not.toContainText('trade.');
  // The named edge is the band around the middle of the book, never the typed price.
  const high = /buy prices up to ([\d,.]+)/.exec(await note.innerText())[1].replaceAll(',', '');
  expect(toUnits(high)).toBeLessThan(toUnits(above));
  expect(toUnits(high)).toBeGreaterThan(toUnits(ask));
  await expect(buyForm(page).getByRole('button', { name: 'Buy BTC', exact: true })).toBeDisabled();
  expect(sent).toHaveLength(0);

  // The person chooses to amend: the price moves to the band's buy edge, and the ticket flags it as adjusted.
  const amend = buyForm(page).getByTestId('dk-band-edge');
  await expect(amend).toHaveText(`Move my price to the band edge, ${high} USDT`);
  await previewed(page, () => amend.click());
  await expect(priceBox).toHaveValue(high);
  await expect(buyForm(page).getByTestId('dk-adjusted')).toHaveText(
    `Adjusted: your price ${above} was moved to the band edge, ${high} USDT.`,
  );
  await expect(buyForm(page).getByTestId('dk-note--bad')).toHaveCount(0);
  await expect(buyForm(page).getByRole('button', { name: 'Buy BTC', exact: true })).toBeEnabled();
  await stepPicture();
  // Amending sends nothing and holds nothing: the order goes only when the person reviews and confirms it.
  expect(sent).toHaveLength(0);
  expect(held(await (await api(who)).balances(), 'USDT')).toBe(before);
});

test(`${J}, part of #5, checked on today's custodial desk: reaches the open-order cap: the next order is refused with the cap and how many are open, nothing held`, async ({
  page,
}) => {
  const who = account();
  const rules = await rulesOf();
  const cap = Number(rules.protection.openOrdersPerMarket);
  expect(Number.isInteger(cap) && cap > 0).toBe(true);
  const trader = await api(who);
  const price = await awayBid(95);
  const amount = amountFor(price, rules.lot);
  const placed = [];
  try {
    for (let i = (await openOrders(who)).length; i < cap; i++) {
      const res = await trader.post('/api/v1/orders', {
        symbol: SYMBOL,
        type: 'limit',
        side: 'buy',
        amount,
        price,
        timeInForce: 'GTC',
        clientOrderId: `${J}-5-${Date.now()}-${i}`,
      });
      expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBeLessThan(300);
      placed.push(res.body.id);
    }
    expect(await openOrders(who)).toHaveLength(cap);
    const before = held(await trader.balances(), 'USDT');

    await openDesk(page, who);
    const sent = placements(page);
    await tab(page, 'Limit').click();
    await buyForm(page).getByRole('textbox', { name: 'Price' }).fill(price);
    await previewed(page, () => buyForm(page).getByRole('textbox', { name: 'Amount' }).fill(amount));
    const note = buyForm(page).getByTestId('dk-note--bad');
    await expect(note).toContainText('Too many open orders');
    await expect(note).toContainText(`You have ${cap} open orders here and this market allows ${cap}.`);
    await expect(buyForm(page).getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
    expect(sent).toHaveLength(0);

    // The service refuses the same send on its own, before any hold.
    const refused = await trader.post('/api/v1/orders', {
      symbol: SYMBOL,
      type: 'limit',
      side: 'buy',
      amount,
      price,
      timeInForce: 'GTC',
      clientOrderId: `${J}-5-over-${Date.now()}`,
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.body)).toContain('trade.operator_throttle');
    expect(await openOrders(who)).toHaveLength(cap);
    expect(held(await trader.balances(), 'USDT')).toBe(before);
  } finally {
    for (const id of placed) await trader.delete(`/api/v1/orders/${id}?symbol=BTC%2FUSDT`);
  }
  expect(await openOrders(who)).toHaveLength(0);
});

test(`${J}, part of #6, checked on today's custodial desk: trades a pair whose band or cap the owner has not published: a typed refusal names the missing rule, nothing held`, async ({
  page,
}) => {
  const who = account();
  const pair = 'BTC/USDC';
  const published = (await rulesOf(pair)).protection;
  expect(published.collar).not.toBe('not set');
  expect(published.openOrdersPerMarket).not.toBe('not set');
  expect(fund(who.email, 'USDC', '500').tx).toBeTruthy();
  const trader = await api(who);
  const before = held(await trader.balances(), 'USDC');
  const price = await awayBid(95, pair);
  const amount = amountFor(price, (await rulesOf(pair)).lot);
  const send = (key) =>
    trader.post('/api/v1/orders', {
      symbol: pair,
      type: 'limit',
      side: 'buy',
      amount,
      price,
      timeInForce: 'GTC',
      clientOrderId: `${J}-6-${key}-${Date.now()}`,
    });
  try {
    tool('local-test-gates.mjs', 'risk', pair, 'collar=unset', 'throttle=unset');
    await expect.poll(async () => (await rulesOf(pair)).protection.collar).toBe('not set');

    // The desk shows the rule as not published, and the order check refuses in words before review.
    await openDesk(page, who, pair);
    const sent = placements(page);
    const rules = page.locator('details[data-testid="dk-rules"]');
    await rules.locator('summary').click();
    const row = (name) => rules.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) });
    await expect(row('Price band').locator('dd')).toHaveText('Not published');
    await expect(row('Open orders').locator('dd')).toHaveText('Not published');
    await tab(page, 'Limit').click();
    await buyForm(page).getByRole('textbox', { name: 'Price' }).fill(price);
    await previewed(page, () => buyForm(page).getByRole('textbox', { name: 'Amount' }).fill(amount));
    const note = buyForm(page).getByTestId('dk-note--bad');
    await expect(note).toContainText('No price band is published');
    await expect(note).not.toContainText('trade.');
    await expect(buyForm(page).getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
    expect(sent).toHaveLength(0);

    // The service refuses on its own, naming the rule, before any hold.
    const noBand = await send('band');
    expect(noBand.status).toBe(503);
    expect(JSON.stringify(noBand.body)).toContain('trade.price_band_unset');

    // With the band back and the cap still missing, an order that would rest is refused for the cap.
    tool('local-test-gates.mjs', 'risk', pair, `collar=${published.collar}`);
    await expect.poll(async () => (await rulesOf(pair)).protection.collar).toBe(published.collar);
    const noCap = await send('cap');
    expect(noCap.status).toBe(503);
    expect(JSON.stringify(noCap.body)).toContain('trade.open_orders_cap_unset');
    expect(await openOrders(who, pair)).toHaveLength(0);
    expect(held(await trader.balances(), 'USDC')).toBe(before);
  } finally {
    tool('local-test-gates.mjs', 'risk', pair, `collar=${published.collar}`, `throttle=${published.openOrdersPerMarket}`);
  }
  const restored = (await rulesOf(pair)).protection;
  expect([restored.collar, restored.openOrdersPerMarket]).toEqual([published.collar, published.openOrdersPerMarket]);
});

test(`${J}, part of #7, checked on today's custodial desk: sends an order whose request deadline has passed: refused as expired before any hold`, async () => {
  const who = account();
  const rules = await rulesOf();
  const trader = await api(who);
  const before = held(await trader.balances(), 'USDT');
  const price = await awayBid(95);
  const order = {
    symbol: SYMBOL,
    type: 'limit',
    side: 'buy',
    amount: amountFor(price, rules.lot),
    price,
    timeInForce: 'GTC',
    clientOrderId: `${J}-7-${Date.now()}`,
    requestDeadline: new Date(Date.now() - 60_000).toISOString(),
  };
  const refused = await trader.post('/api/v1/orders', order);
  expect(refused.status).toBeGreaterThanOrEqual(400);
  expect(refused.status).toBeLessThan(500);
  expect(JSON.stringify(refused.body)).toContain('trade.request_expired');
  expect(await openOrders(who)).toHaveLength(0);
  expect(held(await trader.balances(), 'USDT')).toBe(before);
  // The same order with a deadline still ahead goes through, so the refusal was the deadline and nothing else.
  const ahead = await trader.post('/api/v1/orders', {
    ...order,
    clientOrderId: `${J}-7b-${Date.now()}`,
    requestDeadline: new Date(Date.now() + 60_000).toISOString(),
  });
  expect(ahead.status, JSON.stringify(ahead.body).slice(0, 300)).toBeLessThan(300);
  await trader.delete(`/api/v1/orders/${ahead.body.id}?symbol=BTC%2FUSDT`);
  expect(held(await trader.balances(), 'USDT')).toBe(before);
});
