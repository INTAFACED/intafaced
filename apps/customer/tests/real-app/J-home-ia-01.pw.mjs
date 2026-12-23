// World: book, restart
import { createHash } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { absentIn } from './absent.mjs';
import { test, expect } from './journey.mjs';
import { api, ORIGIN, restartService, toUnits } from './stack.mjs';
import { openHow, signIn, signUp, verify } from './desk.mjs';
import { PASSKEY_ORIGIN, addPasskey, virtualAuthenticator } from './identity-factors.mjs';
import { CHAIN_ID } from './dex.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { fundAtPartner, holdAtPartner, partnerBookMoves, partnerMainBalance } from './partner.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { otherTraderKey, otherTraderRun, sameDecimal, testDeposit, venueBalance, venueRecord, walletDoorAct } from './venue.mjs';
import { serviceDb } from './support-request.mjs';
import { grouped, needsYou, startedSteps, statuses, connectsWallet, homeDrawn, openMore } from './home-steps.mjs';

// J-home-ia-01 #4 #5 #6 #8 #9, in the running app (docs/roadmap/journeys.json): I open the app and see where I stand, on
// the launch model, custody off as launch runs it: INTAFACED holds none of the money. Tests titled
// "J-home-ia-01 #<n>" prove a whole step; #1, #2 and #3, the total, are in J-home-ia-01-venue.pw.mjs.
//
// TEST setup (beforeAll, not a step): one verified TEST person whose bank money is held at the stack's TEST partner bank
// (`testPartner.set({ custody: 'off' })`), with four TEST pay-ins there: USDT 1000, BTC 0.01, EUR 25, then USDT
// 0.123456789012345678. Recent activity is the partner's own record of those moves. Nothing is funded through our ledger.
const J = 'J-home-ia-01';
/** The four TEST pay-ins at the partner, oldest first: the newest has all 18 decimals, so the list must show every digit. */
const PAY_INS = [
  ['USDT', '1000'],
  ['BTC', '0.01'],
  ['EUR', '25'],
  ['USDT', '0.123456789012345678'],
];

test.describe.configure({ mode: 'serial' });

let who;

/** The bank's own valuation for this person (the partner's figures, since the partner holds their money), as Home shows it. */
async function bankSummary() {
  const { status, body } = await (await api(who)).get('/api/bank/trpc/portfolio.summary');
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}
const usd = (summary) => (summary.totalUsd === null ? null : `$${grouped(summary.totalUsd)}`);
const HOME_TOTAL = '[data-testid="home-total"]';
/** What the total on the page says it is (the hero number's spoken label). */
async function spokenTotal(page) {
  const figure = page
    .locator(
      HOME_TOTAL.split(',')
        .map((scope) => `${scope.trim()} [data-slot="hero-number"]`)
        .join(', '),
    )
    .first();
  return figure.locator('[role=img]').first().getAttribute('aria-label');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage();
  try {
    who = await signUp(page, 'hm');
    await verify(page, who);
    await holdAtPartner(who);
    // One pay-in per asset and amount, each under a business key of this person, so a rerun meets the same moves.
    for (const [i, [asset, amount]] of PAY_INS.entries()) await fundAtPartner(who, `hm01:${who.handle}:${i}`, asset, amount);
    expect(await partnerMainBalance((await api(who)).userId, 'USDT')).toBe('1000.123456789012345678');
  } finally {
    await page.close();
  }
});

test(`${J} #5 Recent activity lists the three newest movements to the last digit, each opening its record; an empty account says so`, async ({
  page,
  browser,
  stepPicture,
}) => {
  test.setTimeout(120_000);
  await signIn(page, who);
  await page.goto('/');
  const list = page.locator('section[aria-labelledby="home-activity-title"]');
  await expect(list.getByRole('heading', { name: /Recent activity/ })).toBeVisible();
  const rows = list.getByTestId('home-activity__row');
  await expect(rows).toHaveCount(3);
  // Newest first: the partner's own record of the four TEST pay-ins, USDT 1000, BTC 0.01, EUR 25, then USDT
  // 0.123456789012345678. Each is a deposit on the person's main account at the partner.
  await expect(rows.nth(0)).toContainText('+0.123456789012345678 USDT');
  await expect(rows.nth(1)).toContainText('+25 EUR');
  await expect(rows.nth(2)).toContainText('+0.01 BTC');
  for (let i = 0; i < 3; i++) await expect(rows.nth(i).getByTestId('home-activity__kind')).toHaveText('Deposit');
  await expect(list.getByRole('link', { name: 'Money', exact: true })).toHaveAttribute('href', '/money/activity');
  // The three lines are the partner's own moves, as its book lists them, newest first.
  const userId = (await api(who)).userId;
  const moves = (await partnerBookMoves(userId)).slice(-3).reverse();
  for (const move of moves) expect(move.to).toMatchObject({ owner: userId, spaceId: null });
  expect(moves.map((move) => [move.to.assetId, move.amount])).toEqual([
    ['USDT', '0.123456789012345678'],
    ['EUR', '25'],
    ['BTC', '0.01'],
  ]);

  // Each row opens that movement's own record: three different links, each landing on the record its id names.
  const assets = ['USDT', 'EUR', 'BTC'];
  const hrefs = [];
  for (let i = 0; i < 3; i++) hrefs.push(await rows.nth(i).getAttribute('href'));
  for (const href of hrefs) expect(href).toMatch(/^\/money\/activity\/.+/);
  expect(new Set(hrefs).size).toBe(3);
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      await page.goto('/');
      await expect(rows).toHaveCount(3);
    }
    await expect(rows.nth(i)).toHaveAttribute('href', hrefs[i]);
    await rows.nth(i).click();
    await expect(page).toHaveURL(hrefs[i]);
    // The record it opens is that movement's own: its record number is the row's id, which names the partner's own move
    // (its id in the partner's book), in the row's asset.
    const id = decodeURIComponent(hrefs[i].slice('/money/activity/'.length));
    expect(id).toContain(moves[i].id);
    await expect(page.locator('main')).toContainText(id);
    await expect(page.locator('main')).toContainText(assets[i]);
  }
  await page.goto('/');
  await expect(rows).toHaveCount(3);
  await stepPicture(page);

  // A new, verified account with nothing in it has nothing to list, and says so instead of showing sample rows.
  const fresh = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const empty = await fresh.newPage();
  const nobody = await signUp(empty, 'hme');
  // Before verification the bank refuses the read: Home says what the card will hold once verified, not a bare
  // "couldn't load", and does not repeat the summary's own ask (one ask per page). The summary asks in Home's own
  // words, with Verify now as its main key and no Deposit key beside it (intafaced#16140).
  await empty.goto('/');
  const refused = empty.locator('section[aria-labelledby="home-activity-title"]');
  await expect(refused.locator('[data-slot="state-block"]')).toContainText('Your activity shows here once you’re verified');
  await expect(refused).not.toContainText('Couldn’t load your activity');
  await expect(refused).not.toContainText('Verify your identity first');
  await expect(empty.getByText(/Verify your identity first/)).toHaveCount(0);
  await expect(empty.getByText('Verify to see your balance and add money.', { exact: true })).toHaveCount(1);
  await expect(empty.getByTestId('home-hero').getByRole('link', { name: 'Verify now', exact: true })).toHaveAttribute(
    'href',
    '/verification',
  );
  await expect(empty.getByTestId('home-actions')).toHaveCount(0);
  await verify(empty, nobody);
  await holdAtPartner(nobody);
  await signIn(empty, nobody);
  await empty.goto('/');
  const none = empty.locator('section[aria-labelledby="home-activity-title"]');
  await expect(none).toContainText('No activity');
  await expect(none).toContainText('Deposits, trades and transfers show here.');
  await expect(none.getByTestId('home-activity__row')).toHaveCount(0);
  await fresh.close();
});

test(`${J} #5 with the owner's number of movements blank, Recent activity says it is not set and lists none`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  // How many movements Home lists is an owner value (svc-ops home.config, OPS_HOME_RECENT_ACTIVITY_LIMIT). The stack sets
  // a TEST number for the other steps; here svc-ops restarts with it blank, and is put back after.
  await restartService('ops', { LOCAL_STACK_OPS_HOME_RECENT_ACTIVITY_LIMIT: 'off' });
  try {
    await signIn(page, who);
    await page.goto('/');
    const list = page.locator('section[aria-labelledby="home-activity-title"]');
    const unset = list.locator('[data-slot="state-block"]');
    await expect(unset).toContainText('Number of movements not set', { timeout: 30_000 });
    // The typed refusal's code, as the shared state block prints it.
    await expect(unset).toContainText('home.recent_activity_limit_unset');
    await expect(list.getByTestId('home-activity__row')).toHaveCount(0);
    // The rest of Home is unaffected: the total is the bank's own figure for the partner's balances.
    await expect.poll(() => spokenTotal(page)).toBe(usd(await bankSummary()));
    await stepPicture(page);
  } finally {
    await restartService('ops', { LOCAL_STACK_OPS_HOME_RECENT_ACTIVITY_LIMIT: undefined });
  }
});

test(`${J} #5 a failed activity read says so with Try again, and the rest of Home is unaffected`, async ({ page, stepPicture }) => {
  test.setTimeout(300_000);
  // The bank restarts with its TEST fault on (BANK_ACTIVITY_TEST_FAULT): every read of the history fails inside the
  // running bank, the partner's record of a partner-held person's moves included, while their balances still answer.
  // Put back after.
  await restartService('bank', { LOCAL_STACK_BANK_ACTIVITY_FAULT: 'on' });
  try {
    await signIn(page, who);
    await page.goto('/');
    const list = page.locator('section[aria-labelledby="home-activity-title"]');
    const failed = list.locator('[data-slot="state-block"]');
    await expect(failed).toContainText('Couldn’t load your activity.', { timeout: 30_000 });
    await expect(failed.getByRole('button', { name: /Try again/ })).toBeVisible();
    await expect(list.getByTestId('home-activity__row')).toHaveCount(0);
    // The rest of Home is unaffected: the total is the bank's own figure to the cent, and Needs you still answers.
    await expect.poll(() => spokenTotal(page)).toBe(usd(await bankSummary()));
    await needsYou(page).settled();
    await stepPicture(page);
  } finally {
    await restartService('bank', { LOCAL_STACK_BANK_ACTIVITY_FAULT: undefined });
  }
  // With the bank reading again, Try again lists the movements.
  const list = page.locator('section[aria-labelledby="home-activity-title"]');
  await list.getByRole('button', { name: /Try again/ }).click();
  await expect(list.getByTestId('home-activity__row')).toHaveCount(3, { timeout: 30_000 });
});

/** A new person, verified by the stack's TEST operators, their money at the TEST partner, signed in again on a page of their own. */
async function approvedPerson(browser, prefix) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const who = await signUp(page, prefix);
  await verify(page, who);
  await holdAtPartner(who);
  await signIn(page, who);
  return { who, page, context };
}

/** Presses "Verify now" where a bank room says what it needs: identity records the ask, and Verification opens. */
async function asksToVerify(page, room, panel = page.getByRole('main')) {
  await page.goto(room);
  const asked = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/kyc.'));
  await panel.getByRole('link', { name: 'Verify now', exact: true }).first().click();
  expect((await asked).status()).toBe(200);
  await expect(page).toHaveURL(/\/verification$/);
}

test(`${J} #4 Needs you asks nobody to verify until they ask for the bank account or a card; then one item links to Verification, and it is gone after approval`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const other = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  // Home as the beta draws it: the person's total is the venue's, and the bank holds nothing until it is asked for.
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  try {
    const page = await context.newPage();
    const fresh = await signUp(page, 'hmw');
    const { work, rows, settled } = needsYou(page);

    // Before: nothing asks them to verify, anywhere on Home.
    await page.goto('/home');
    await settled();
    await expect(work.locator('[data-complete="true"]')).toHaveCount(1, { timeout: 30_000 });
    await expect(rows).toHaveCount(0);
    await expect(page.getByRole('main').getByText(/verify your identity/i)).toHaveCount(0);

    // Asks for a card: its room says what it needs, and "Verify now" asks for it.
    await asksToVerify(page, '/bank/cards');

    // After: identity's one item, linking to Verification, and nothing else.
    await page.goto('/home');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-kind', 'verification');
    await expect(rows.first()).toHaveAttribute('href', '/verification');
    await expect(rows.first()).toContainText('Verify your identity');
    await settled();
    await expect(work).not.toContainText('Nothing needs you');
    // The row, in Where you stand, opens the Verification room.
    await openHow(page);
    await rows.first().click();
    await expect(page).toHaveURL(/\/verification$/);

    // Someone else asks for the bank account instead, in the bank's own room: the same one item, where there was none.
    const banking = await other.newPage();
    await signUp(banking, 'hmb');
    const theirs = needsYou(banking);
    await banking.goto('/home');
    await theirs.settled();
    await expect(theirs.work.locator('[data-complete="true"]')).toHaveCount(1, { timeout: 30_000 });
    await absentIn(banking.getByRole('main'), theirs.rows);
    // Its panels draw one by one and only the topmost keeps "Verify now": Your spaces, whose link is never hidden.
    await asksToVerify(banking, '/bank', banking.locator('section:has(> header h2:text-is("Your spaces"))'));
    await banking.goto('/home');
    await expect(theirs.rows).toHaveCount(1);
    await expect(theirs.rows.first()).toHaveAttribute('data-kind', 'verification');
    await expect(theirs.rows.first()).toHaveAttribute('href', '/verification');

    // Approved by the stack's TEST operators: on the next load the item is gone, read from identity's record.
    await verify(page, fresh);
    await holdAtPartner(fresh);
    await signIn(page, fresh);
    await page.goto('/');
    await settled();
    await expect(rows).toHaveCount(0);
    await expect(work.locator('[data-kind="verification"]')).toHaveCount(0);
    // The picture is of Home drawn and of the list's own answer, not of their loading placeholders.
    await homeDrawn(page);
    await openHow(page);
    await expect(work.locator('[data-complete="true"]')).toBeVisible({ timeout: 30_000 });
    await expect(rows).toHaveCount(0);
    await stepPicture(page);
  } finally {
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off' });
    await context.close();
    await other.close();
  }
});

test(`${J} #9 with nothing to do, the list says nothing needs you`, async ({ browser, stepPicture }) => {
  test.setTimeout(300_000);
  const { page, context } = await approvedPerson(browser, 'hmn');
  const { work, rows, settled } = needsYou(page);
  await page.goto('/');
  await settled();
  await expect(rows).toHaveCount(0);
  // Home's face asks for nothing, and the list itself, in Where you stand, says so.
  await expect(page.getByTestId('home-needs')).toHaveCount(0);
  await openHow(page);
  await expect(work.getByText(/Nothing needs you right now\./)).toBeVisible();
  await stepPicture(page);
  await context.close();
});

test(`${J} #8 with the margin warning level blank, a loan far over any level adds no margin item to the list`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who: fresh, page, context } = await approvedPerson(browser, 'hmm');
  const { work, settled } = needsYou(page);
  const client = await api(fresh);
  // The bank lends nothing while customers' money is off, so no product is offered. The TEST loan is written into the
  // bank's own records instead: 1000 USDT owed with nothing pledged and no margin call open. Any level the bank assumed
  // would list this loan, or refuse the whole list because the loan can't be marked.
  const products = await client.get(`/api/bank/trpc/loans.products?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  expect(products.status, JSON.stringify(products.body).slice(0, 300)).toBe(200);
  expect(products.body.result.data).toEqual([]);
  const sql = await serviceDb('svc_bank');
  let loanId;
  try {
    const [product] = await sql`
      INSERT INTO bank.loan_products (name, debt_asset_id, collateral_asset_id, quote_asset_id, apr_bps, max_ltv_bps,
        margin_call_ltv_bps, liquidation_ltv_bps, insolvency_ltv_bps, target_ltv_bps, penalty_bps, max_tranche_bps,
        grace_seconds, status)
      VALUES ('TEST loan, not on offer', 'USDT', 'BTC', 'USDT', 1000, 5000, 7500, 8500, 9500, 4000, 500, 5000, 86400, 'closed')
      RETURNING id`;
    const [loan] = await sql`
      INSERT INTO bank.loans (product_id, user_id, debt_asset_id, collateral_asset_id, quote_asset_id, apr_bps, principal, status)
      VALUES (${product.id}, ${client.userId}, 'USDT', 'BTC', 'USDT', 1000, '1000', 'active')
      RETURNING id`;
    loanId = loan.id;

    // The bank's own answer for this person holds no margin item and no refusal, and Home's list shows none and no error.
    const bankItems = await client.get('/api/bank/trpc/workItems.list');
    expect(bankItems.status, JSON.stringify(bankItems.body).slice(0, 300)).toBe(200);
    expect(bankItems.body.result.data.items.filter((item) => item.kind === 'margin_health')).toEqual([]);
    await page.goto('/');
    await settled();
    await expect(work.locator('[data-kind="margin_health"]')).toHaveCount(0);
    await openHow(page);
    await expect(work.getByText(/Nothing needs you right now\./)).toBeVisible();
    await stepPicture(page);
    // The bank itself holds this loan as open, with nothing pledged, after the list was read.
    const loans = await client.get(`/api/bank/trpc/loans.list?input=${encodeURIComponent(JSON.stringify({ limit: 10 }))}`);
    expect(loans.status, JSON.stringify(loans.body).slice(0, 300)).toBe(200);
    expect(loans.body.result.data.map(({ id, status, outstandingPrincipal }) => [id, status, toUnits(outstandingPrincipal)])).toEqual([
      [loanId, 'active', toUnits('1000')],
    ]);
  } finally {
    if (loanId) await sql`UPDATE bank.loans SET status = 'repaid', closed_at = now() WHERE id = ${loanId}`;
    await sql.end();
    await context.close();
  }
});

test(`${J}, part of #4: while Home's owner values cannot be read, Needs you says so with Try again, never "nothing needs you"`, async ({
  page,
}) => {
  await signIn(page, who);
  // The one outside thing in this run: the browser cannot reach svc-ops' home.config (the service itself is untouched).
  let fail = true;
  await page.route('**/home.config**', (route) => (fail ? route.abort('connectionrefused') : route.continue()));
  await page.goto('/');
  // Home's own card says the list couldn't be read, and so does the list in Where you stand.
  await expect(page.getByTestId('home-needs-unread').getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  const work = page.locator('section[aria-labelledby="home-work-title"]');
  await openHow(page);
  await expect(work.locator('[data-slot="state-block"]')).toBeVisible();
  await expect(work).not.toContainText('Nothing needs you');
  fail = false;
  await work.getByRole('button', { name: /Try again/ }).click();
  await expect(work.getByText('Nothing needs you right now.', { exact: true })).toBeVisible();
});

/** The TEST USDT #6 pays in at the partner bank, outside the venue, and the TEST USDC the TEST venue then credits to the trading account. */
const PARTNER_USDT = '100';
const VENUE_USDC = '25';

/**
 * The person's first trade, on their own venue account: on this file's own TEST market (ownSpotMarket: its book is empty
 * and no other file trades it), another TEST trader, funded on the TEST venue only, rests a sell of 1 at 1 USDC, and the
 * person's own wallet signs an immediate-or-cancel buy of it through our door. The venue's own record then lists the fill.
 */
async function firstVenueTrade(who, walletKey, owner) {
  const { symbol, base } = await ownSpotMarket(J, 'HM', 'T');
  const seller = `${J}-6-seller-${symbol}`;
  expect(await testDeposit(otherTraderKey(seller).address, base, '1', `seed:${seller}:${base}`)).toBe(true);
  const order = (side, key) => ({
    kind: 'place_order',
    symbol,
    side,
    type: 'limit',
    amount: '1',
    price: '1',
    timeInForce: side === 'sell' ? 'GTC' : 'IOC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  });
  expect(await otherTraderRun(seller, order('sell', `order:${seller}:sell`))).toMatchObject({ definite: true, accepted: true });
  const session = await api(who);
  const buy = order('buy', `order:${owner}:${symbol.toLowerCase()}:${J}-6-first-trade`);
  // Our door re-reads the venue's market list on a miss (user-venue-door.ts MARKET_MISS_REREAD_MS): wait until it knows
  // the market a moment old, with a preview, which sends nothing and holds nothing.
  await expect
    .poll(async () => (await session.post('/api/v1/venue/preview', { owner, intent: buy })).status, { timeout: 30_000, intervals: [2_000] })
    .toBe(200);
  await walletDoorAct(session, privateKeyToAccount(walletKey), { intent: buy });
  await expect
    .poll(
      async () =>
        (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.filter((f) => f.symbol === symbol).length,
      {
        timeout: 20_000,
      },
    )
    .toBe(1);
}

test(`${J} #6 a brand-new account's Get started list has register done and the rest open with links; a deposit the venue reports in the trading account turns Add money done on the next load and a deposit outside it does not; the tile goes when all five are done; a cleared browser changes nothing`, async ({
  browser,
  stepPicture,
}) => {
  // Two restarts of svc-trade around the step: the user-venue door on, then off again.
  test.setTimeout(600_000);
  // Passkeys belong to the stack's relying party, localhost, so this person uses the app there.
  const context = await browser.newContext({ baseURL: PASSKEY_ORIGIN, viewport: { width: 1440, height: 900 } });
  const cleared = async (page) => {
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.reload();
  };
  try {
    // The launch model for this step: svc-trade's user-venue door on, which starts the stack's TEST venue. It is put back
    // off after the step, so every other step of this file runs with the door off as before.
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
    const page = await context.newPage();
    const fresh = await signUp(page, 'hmg');
    await page.goto('/');
    const open = await startedSteps(page);
    expect(statuses(open)).toEqual({ register: 'done', secure: 'todo', deposit: 'todo', trade: 'todo', alert: 'todo' });
    expect(open.secure.href).toBe('/uc/safe');
    expect(open.deposit.href).toBe('/wallet/venue');
    expect(open.trade.href).toBe('/trade/buy');
    expect(open.alert.href).toBe('/notifications?view=alerts');
    // Identity verification is not among them: no step of the tile is it, and none leads to Verification.
    expect(Object.keys(open)).not.toContain('verify');
    await expect(page.locator('section[aria-labelledby="home-started-title"] a[href^="/verification"]')).toHaveCount(0);
    await expect(page.getByTestId('home-started__count')).toHaveText('1 of 5 done');

    // Nothing is kept in the browser: with its storage cleared, the same steps come back from the account.
    await cleared(page);
    expect(statuses(await startedSteps(page))).toEqual(statuses(open));

    // Verified, then TEST money paid in outside the venue: at the TEST partner bank, which holds the person's bank money
    // on the launch model (our own ledger holds no customer money with custody off). The partner holds it, our ledger
    // holds nothing, and Add money stays open on the next load.
    await verify(page, fresh);
    await holdAtPartner(fresh);
    await signIn(page, fresh);
    const client = await api(fresh);
    expect((await fundAtPartner(fresh, `hm01-6:${fresh.handle}`, 'USDT', PARTNER_USDT)).balance).toBe(PARTNER_USDT);
    expect(await partnerMainBalance(client.userId, 'USDT')).toBe(PARTNER_USDT);
    const ledgerUsdt = async () => toUnits((await client.balances()).USDT?.total ?? '0');
    const verified = { register: 'done', secure: 'todo', deposit: 'todo', trade: 'todo', alert: 'todo' };
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(verified);

    // The person connects a wallet: its venue account is their trading account. The venue's own record holds nothing in
    // it yet, so Add money is still open.
    const walletKey = testWalletKey();
    const owner = await connectsWallet(browser, fresh, walletKey);
    expect((await venueRecord(owner, '/balances')).value.filter((balance) => !sameDecimal(balance.total, '0'))).toEqual([]);
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(verified);

    // TEST money into the trading account at the venue (the TEST venue's deposit control, keyed by this person's own
    // chain-transfer-shaped reference). The venue's own record reports it, and on the next load Add money is done.
    const depositRef = `${CHAIN_ID}:0x${createHash('sha256').update(`${J}-6-venue-deposit:${fresh.handle}`).digest('hex')}:0`;
    expect(await testDeposit(owner, 'USDC', VENUE_USDC, depositRef)).toBe(true);
    expect(sameDecimal((await venueBalance(owner, 'USDC')).total, VENUE_USDC)).toBe(true);
    const funded = { ...verified, deposit: 'done' };
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(funded);
    await expect(page.getByTestId('home-started__count')).toHaveText('2 of 5 done');
    // Neither deposit posted anything to our ledger.
    expect(await ledgerUsdt()).toBe(0n);
    expect((await client.balances()).USDC?.total ?? '0').toMatch(/^0(\.0+)?$/);

    // A passkey from Security and a price alert: five done, the first trade still open.
    await virtualAuthenticator(page);
    await addPasskey(page);
    // A sign-in of its own for the calls that follow: the one above may have run out by now.
    const trader = await api(fresh);
    const alert = await trader.post('/api/notify/trpc/notify.createAlert', {
      kind: 'price',
      market: { kind: 'venue', symbol: 'BTC-PERP' },
      direction: 'above',
      targetPrice: '10000000',
    });
    expect(alert.status, JSON.stringify(alert.body).slice(0, 300)).toBe(200);
    const allButTrade = { ...funded, secure: 'done', alert: 'done' };
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(allButTrade);
    await expect(page.getByTestId('home-started__count')).toHaveText('4 of 5 done');
    await openHow(page);
    await stepPicture(page);

    // Still nothing kept in the browser: cleared again, the same four are done, Add money from the venue's record.
    await cleared(page);
    expect(statuses(await startedSteps(page))).toEqual(allButTrade);

    // A first trade, on the person's own venue account.
    await firstVenueTrade(fresh, walletKey, owner);

    // Every step done: the tile has nothing left to say and is gone, on a Home that is drawn. A visit draws the tile
    // while its steps are read (none before this one found it complete), so it leaves only once all five are done.
    const tile = page.locator('section[aria-labelledby="home-started-title"]');
    await page.goto('/');
    await openMore(page);
    await homeDrawn(page);
    await expect(tile).toHaveCount(0, { timeout: 20_000 });
    // And it stays gone with the browser cleared: a new visit draws it while it reads, then every step answers done.
    await cleared(page);
    await openMore(page);
    await homeDrawn(page);
    await expect(tile).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off' });
    await context.close();
  }
});
