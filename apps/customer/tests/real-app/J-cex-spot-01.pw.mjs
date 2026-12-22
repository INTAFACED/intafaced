// World: book, restart, gates, stack
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import path from 'node:path';
import { api, fromUnits, journeyState, ROOT, signUpInBrowser, toUnits, signOutBrowser, restartService } from './stack.mjs';
import { confirm, deskPath, held, openDesk, reviewSheet, signIn } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { aboutYou, reachAboutYou, sheet } from './way-in.mjs';
import { createPublicClient, http, pad } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAIN_ID, connectWhenAsked, fundOnTestChain, testChain } from './dex.mjs';
import {
  otherVenueTrader,
  testVenue,
  testVenueId,
  venueBalance,
  venueBook,
  venueFills,
  venueOff,
  venueOn,
  venueOpenOrders,
  venueOrder,
  venueRead,
  venueStatus,
  TEST_VENUE,
  VENUE_SPOT,
} from './venue-reads.mjs';

// J-cex-spot-01, in the running app (docs/roadmap/journeys.json). One test per step, titled "J-cex-spot-01 #<n>", run in
// order on one TEST account. Every number here is a TEST number on the local stack. The person's venue account (its
// balances, locks, orders, fills and withdrawals) is read from the venue (venue-reads.mjs), never from our ledger or engine;
// the ledger is read only where a step says it posts nothing.
const J = 'J-cex-spot-01';
/** The venue's TEST market the Starts line names, BTC/USDC, as the desk names it, and its desk's path. */
const DESK_SYMBOL = 'BTC/USDC';
const VENUE_DESK = '/trade/spot/BTC-USDC';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
/**
 * A dollar figure as the app writes one (num.money in apps/customer/src/data/figures.ts): two decimals, and "<$0.01" for a
 * non-zero figure below half a cent.
 */
const DOLLARS = String.raw`(?:\$[\d,]+\.\d{2}|<\$0\.01)`;

test.describe.configure({ mode: 'default' });

// The venue's own figures need the user-venue door on, in front of the LOCAL TEST venue (venue-reads.mjs); it is put back
// off after the file, as every other journey expects it.
test.beforeAll(() => venueOn());
test.afterAll(() => venueOff());

function account() {
  const who = run.read().account;
  if (!who) throw new Error(`${J} #2 made no account, so this step has no one to act as`);
  return who;
}

/** The journey stack's owner market price protection: TEST 50 bps (tooling/scripts/local-stack-services/trade.mjs). */
const STACK_PROTECTION_BPS = 50n;

/** A number as the room draws it ("65,000.10", "60.12 USDT", "$1.20"), as scaled units, so it compares to the service's. */
function shownUnits(text) {
  const found = /[+−-]?[\d,]+(\.\d+)?/.exec(text.replace(/\$/g, ''));
  if (!found) throw new Error(`no number in "${text}"`);
  return toUnits(found[0].replace(/,/g, '').replace('−', '-').replace('+', ''));
}

/** A decimal the service sent, as scaled units; money on the wire is a decimal string, never a JSON number. */
function wireUnits(value) {
  if (typeof value !== 'string') throw new Error(`not a decimal string on the wire: ${JSON.stringify(value)}`);
  return toUnits(value);
}

/** The venue's size rounded half up to the decimals the book draws, which may move it by 5% at most. */
function asDrawnSize(value, drawn) {
  const unit = toUnits('1') / 10n ** BigInt(drawn.split('.')[1]?.length ?? 0);
  const units = wireUnits(value);
  const rounded = ((units + unit / 2n) / unit) * unit;
  const moved = rounded > units ? rounded - units : units - rounded;
  expect(moved * 20n <= units, `${drawn} is within 5% of ${value}`).toBe(true);
  return rounded;
}

/** A dollar figure from the service as the app shows it (num.money): half up to the cent. */
function asShownUsd(value) {
  const units = wireUnits(value);
  const abs = units < 0n ? -units : units;
  const unit = toUnits('0.01');
  let rounded = (abs / unit + ((abs % unit) * 2n >= unit ? 1n : 0n)) * unit;
  // A non-zero figure that rounds to nothing reads "<$0.01", which shownUnits reads as 0.01.
  if (rounded === 0n && abs !== 0n) rounded = unit;
  return units < 0n ? -rounded : rounded;
}

/** A fresh TEST person, whose password is kept only in the run file (mode 600). */
function person(prefix) {
  const handle = `${prefix}${Date.now().toString(36)}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

test(`${J} #1 opens the app signed out: the live trading desk, with the venue's chart and book, and a ticket whose button reads "Sign in to trade" and opens the sign-up sheet; nothing is asked before it`, async ({
  page,
  stepPicture,
}) => {
  // TEST setup: the TEST venue charts what traded on it, so it is given one past trade.
  const entry = { tradedAt: new Date(Date.now() - 60_000).toISOString(), price: '60000', amount: '0.1', takerSide: 'buy' };
  expect((await testVenue('/test/seed-prints', { symbol: 'BTC-PERP', entries: [entry] })).status).toBe(200);
  // The first page is Home: real prices to look at, and the ways to Markets, a coin and the desk (Nino, 16 Dec 2026).
  await page.goto('/');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByTestId('live-markets').getByRole('row').nth(1)).toBeVisible({ timeout: 30_000 });
  const places = page.getByRole('list', { name: 'Where to go', exact: true });
  await expect(places.getByRole('link', { name: /^Markets/ })).toHaveAttribute('href', '/trade');
  await expect(places.getByRole('link', { name: /^Bitcoin/ })).toHaveAttribute('href', '/coin/BTC');
  await places.getByRole('link', { name: /^Pro Desk/ }).click();
  await expect(page).toHaveURL(/\/trade\/futures/);
  // The desk is the workspace a signed-in trader gets, drawn from the venue's public market list.
  await expect(page.locator('[data-testid=if-futures][data-venue=public]')).toBeVisible({ timeout: 30_000 });
  const market = page.getByTestId('venue-market');
  // Live: the chart draws the venue's candles, and the book's best prices are the venue's own.
  const chart = market.getByTestId('venue-chart');
  await expect(chart.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  const symbol = await market.getAttribute('data-market');
  expect(symbol, 'the desk names the venue market it charts').toBeTruthy();
  // The chart's legend (no pointer over it: the newest candle) on the desk's first interval, 5m, is the venue's newest
  // 5m candle, open, high, low and close, read from the venue on loopback, never the door the desk uses.
  await page.mouse.move(0, 0);
  await expect(async () => {
    const { status: code, body } = await testVenue('/candles', { symbol, interval: '5m', limit: 3 });
    expect(code).toBe(200);
    expect(body.value.length, JSON.stringify(body).slice(0, 200)).toBeGreaterThan(0);
    const newest = body.value.at(-1);
    const ohlc = chart.getByTestId('pc-legend').getByTestId('pc-ohlc');
    const fields = ['openPrice', 'highPrice', 'lowPrice', 'closePrice'];
    for (const [i, field] of fields.entries())
      await expect
        .poll(async () => shownUnits(await ohlc.nth(i).locator('b').innerText()), { message: field, timeout: 1_000 })
        .toBe(wireUnits(newest[field]));
  }).toPass({ timeout: 60_000 });
  // The book: the best bid and best ask drawn are the venue's own best level, price and size, on each side it rests.
  const ladder = page.getByTestId('perps-book-alone');
  await expect(ladder).toBeVisible();
  await expect(ladder.getByTestId('perps-book-long')).toHaveAccessibleName(`Set the ticket to long on ${symbol}`);
  await expect(async () => {
    const { status: code, body } = await testVenue('/book', { symbol, depth: 10 });
    expect(code).toBe(200);
    const { bids, asks } = body.value;
    expect(bids.length + asks.length, 'the venue rests orders on this market').toBeGreaterThan(0);
    for (const [side, best, row] of [
      ['bid', bids[0], (rows) => rows.first()],
      ['ask', asks[0], (rows) => rows.last()],
    ]) {
      const rows = ladder.locator(`[data-testid=perps-book-row][data-side=${side}]`);
      if (!best) {
        await expect(rows).toHaveCount(0, { timeout: 1_000 });
        continue;
      }
      // The best level is drawn on screen, not only present in the page.
      await expect(row(rows)).toBeVisible({ timeout: 1_000 });
      await expect
        .poll(async () => shownUnits(await row(rows).getByTestId('perps-book-price').innerText()), {
          message: `best ${side} price`,
          timeout: 1_000,
        })
        .toBe(wireUnits(best.price));
      await expect(async () => {
        const amount = row(rows).getByTestId('perps-book-amount');
        const [exact, drawn] = await amount.evaluate((cell) => [cell.dataset.size, cell.innerText]);
        expect(wireUnits(exact), `best ${side} size`).toBe(wireUnits(best.amount));
        expect(shownUnits(drawn), `best ${side} size as drawn`).toBe(asDrawnSize(best.amount, drawn));
      }).toPass({ timeout: 1_000 });
    }
  }).toPass({ timeout: 30_000 });
  // Nothing is asked: no sheet, no form to fill in, until the order panel's own key is pressed.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const ticket = page.getByRole('region', { name: 'Order', exact: true });
  await stepPicture();
  await ticket.getByRole('link', { name: 'Sign in to trade', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Sign in or create your account', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/trade\/futures/);
  await expect(chart).toBeAttached();
});

test(`${J} #2 an account the trading checks have not cleared tries a TEST limit buy on BTC-USDC: refused in plain words, nothing held and no order; "About you" opens over the desk for the name and country alone, and the desk then accepts orders with no second sign-in`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  // Made while the owner's sanctions list was blank, so the checks could not run.
  const who = person('jt');
  run.reset({ account: who });
  await restartService('identity', { LOCAL_STACK_IDENTITY_SANCTIONS_LIST: 'off' });
  try {
    expect((await signUpInBrowser(page, who)).state).toBe('not_run');
  } finally {
    await restartService('identity', { LOCAL_STACK_IDENTITY_SANCTIONS_LIST: undefined });
  }
  await signOutBrowser(page.context());
  await venueStatus(who);
  // Every order call the desk could make on the venue door: a refused buy that still sent one shows here.
  const sent = [];
  page.on('request', (r) => {
    const at = new URL(r.url()).pathname;
    if (r.method() === 'POST' && /^\/api\/v1\/venue\/(preview|route-preview|prepare|submit)$/.test(at)) sent.push(at);
  });
  // The person's own TEST wallet on the venue's spot desk for the Starts line's market, BTC/USDC, connected, so the
  // closed Buy is the verification refusal and never a missing wallet.
  const wallet = await personWallet(page);
  await openDesk(page, who, DESK_SYMBOL);
  await expect(page).toHaveURL(new RegExp(`${VENUE_DESK}$`));
  await expect(page.getByTestId('if-desk')).toHaveAttribute('data-venue', 'on');
  await expect(page.getByTestId('if-desk')).toHaveAttribute('data-access', 'verify');
  await connectWallet(page, wallet);
  const owner = wallet.address.toLowerCase();
  // A TEST limit buy, typed and pressed: the button and Enter in the form.
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  await page.getByRole('textbox', { name: /Price/i }).first().fill('60000');
  await page
    .getByRole('textbox', { name: /Amount/i })
    .first()
    .fill('0.001');
  const buy = page.getByRole('button', { name: /Buy BTC/i });
  await expect(buy).toBeDisabled();
  await buy.click({ force: true });
  await page.getByRole('textbox', { name: 'Amount' }).first().press('Enter');
  // The refusal, in plain words, with its way forward.
  const reason = page.locator('#dk-reason-buy');
  await expect(reason).toContainText('Verify your identity first');
  await expect(reason).toContainText('You need a verified account to do this.');
  const way = reason.getByRole('link', { name: 'Verify now', exact: true });
  await expect(way).toBeVisible();
  // No raw code: no dotted or underscored code (denied.kyc_required, trade.venue.kyc_required) anywhere on the desk.
  await expect(page.getByTestId('if-desk')).not.toContainText(/\b[a-z]+(?:\.[a-z_]+)+\b|[a-z]_[a-z]/);
  await expect(reviewSheet(page)).toHaveCount(0);
  // No order exists: nothing went to the venue door, and the venue lists no order for the wallet.
  expect(sent).toEqual([]);
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  expect(await venueFills(who, owner, new Date(0))).toHaveLength(0);
  // Nothing held: the venue locks nothing for the wallet, and our ledger holds nothing for the account.
  for (const asset of ['USDC', 'BTC']) expect(wireUnits((await venueBalance(who, owner, asset)).locked), asset).toBe(0n);
  const ledger = await ledgerOf(who);
  for (const asset of ['USDC', 'USDT', 'BTC']) expect(held(ledger, asset), asset).toBe(0n);
  // The way opens "About you" over the desk, for the name and country alone, never the Verification room: the address stays
  // the desk's and the desk stays drawn behind the sheet.
  await way.click();
  await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${VENUE_DESK}$`));
  await expect(page.getByTestId('if-desk')).toBeAttached();
  const signIns = [];
  page.on('request', (r) => /auth\.(login|webauthn)/.test(r.url()) && signIns.push(r.url()));
  await runChecks(sheet(page), { legalName: `TEST Trader ${who.handle}`, country: 'DE' });
  // Cleared: the sheet goes and the same desk accepts orders, with no second sign-in.
  await expect(sheet(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`${VENUE_DESK}$`));
  await expect(page.getByTestId('if-desk')).not.toHaveAttribute('data-access', 'verify', { timeout: 20_000 });
  await connectWallet(page, wallet);
  await deskAccepts(page, { who, wallet, key: personKey() });
  expect(signIns).toEqual([]);
});

/** The stack's TEST sanctions list entry a trading check must hold (a TEST name only; never a real person). */
const LISTED = { legalName: 'TEST Listed Person', dateOfBirth: '1970-01-01', country: 'DE' };

/** The trading checks' form: legal name and country confirmed, no ID asked. */
async function runChecks(scope, { legalName, country }) {
  const checks = scope.getByRole('form', { name: /trading checks/i });
  await expect(checks).toBeVisible();
  await checks.getByRole('textbox', { name: /legal name/i }).fill(legalName);
  await expect(checks.getByRole('combobox', { name: /country you live in/i })).toHaveValue(country);
  await checks.getByRole('checkbox', { name: /I live in/i }).check();
  await noIdAsked(scope);
  await checks.getByRole('button', { name: /run the checks|submit|continue/i }).click();
}

/** No ID document, selfie or ID vendor for trading. */
async function noIdAsked(scope) {
  await expect(scope.locator('input[type=file]')).toHaveCount(0);
  // The sheet's own promise, "No document, no selfie.", is the one mention allowed; any other selfie is an ask.
  await expect(scope.getByText(/(?<!\bno )selfie|passport|ID document|driving licen[cs]e|identity card/i)).toHaveCount(0);
  await expect(scope.locator('iframe')).toHaveCount(0);
}

/**
 * The open venue desk accepts this person's orders, with `wallet` (its `key`) connected. The venue's own preview of this
 * exact order is answered, its lock in USDC the order's price times its amount. The one thing in the way is the venue's
 * money check, which the desk runs before Confirm (J-cex-spot-02 #6): the venue account holds nothing until #4, so the desk
 * says in words that this order locks more USDC than is free, and never asks to verify. Our place door accepts the same
 * order too: prepared under this person's session and signed by their own TEST wallet key, it goes to the venue, which
 * answers definitely on funds and never on permission. No order rests and nothing is locked or held. Returns the intent.
 */
async function deskAccepts(page, { who, wallet, key }) {
  const owner = wallet.address.toLowerCase();
  const asked = wallet.requests.length;
  const { bid } = await venueBook(VENUE_SPOT);
  const away = fromUnits((bid / 2n / toUnits('1')) * toUnits('1'));
  const amount = '0.001';
  const check = page.waitForResponse((r) => {
    if (r.request().method() !== 'POST' || new URL(r.url()).pathname !== '/api/v1/venue/preview') return false;
    const sent = r.request().postDataJSON();
    const same = (value, want) => typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) && toUnits(value) === toUnits(want);
    return sent?.owner === owner && sent?.intent?.side === 'buy' && same(sent?.intent?.amount, amount) && same(sent?.intent?.price, away);
  });
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  await page.getByRole('textbox', { name: 'Price' }).first().fill(away);
  await page.getByRole('textbox', { name: 'Amount' }).first().fill(amount);
  const answer = await check;
  expect(answer.status()).toBe(200);
  const preview = (await answer.json()).value;
  expect(preview?.lock?.asset, JSON.stringify(preview).slice(0, 400)).toBe('USDC');
  expect(wireUnits(preview.lock.amount)).toBe((toUnits(away) * toUnits(amount)) / toUnits('1'));
  const reason = page.locator('#dk-reason-buy');
  const short = reason.getByTestId('venue-ticket-short');
  await expect(short).toBeVisible();
  await expect(short).toContainText(/Not enough USDC free on your venue account/);
  await expect(short).not.toContainText(/[a-z]+_[a-z_]+/);
  await expect(reason).not.toContainText('Verify your identity first');
  await expect(reason).not.toContainText('Verify now');
  await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
  expect(wallet.requests.length).toBe(asked);
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  const intent = answer.request().postDataJSON().intent;
  const placed = await placeThroughDoor(await api(who), owner, intent, key);
  // Accepted at our door: prepared as this person's own order (its typed data to sign, its action key), where the held
  // person of #3 is refused 403 `denied.kyc_required`.
  expect(placed.prepared.status, JSON.stringify(placed.prepared.body).slice(0, 400)).toBe(200);
  expect(placed.prepared.body.actionKey).toEqual(expect.any(String));
  expect(placed.prepared.body.prepared.typedData).toBeTruthy();
  expect(placed.sent.status, JSON.stringify(placed.sent.body).slice(0, 400)).toBe(200);
  expect(placed.sent.body.outcome, JSON.stringify(placed.sent.body).slice(0, 400)).toMatchObject({
    definite: true,
    accepted: false,
    refusal: { code: 'insufficient_balance' },
  });
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  expect(wireUnits((await venueBalance(who, owner, 'USDC')).locked)).toBe(0n);
  expect(held(await (await api(who)).balances(), 'USDT')).toBe(0n);
  return intent;
}

/** "About you" ends the sheet here, back on the desk: no wallet card, and the person is signed in. */
async function backOnTheDesk(page) {
  await expect(sheet(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page).toHaveURL(/\/trade\/futures/);
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
}

test(`${J} #3 passes the trading checks on "About you" while signing up (no ID document, selfie or vendor): verified for trading and the desk accepts orders with no second sign-in; a hit reads "under review"; a blank list refuses; both end back on the desk`, async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const who = person('jc');
  const key = testWalletKey();
  const wallet = await installTestWallet(page, { chainId: CHAIN_ID, privateKey: key, rpcUrl: testChain().gateUrl });
  await reachAboutYou(page, who);
  await noIdAsked(sheet(page));
  // The checks run before the first session opens: from here on nothing signs this person in a second time.
  const signIns = [];
  page.on('request', (r) => /auth\.(login|webauthn)/.test(r.url()) && signIns.push(r.url()));
  await aboutYou(page, who, { legalName: `TEST Trader ${who.handle}` });
  await expect(page.getByRole('dialog', { name: 'Your wallet', exact: true })).toBeVisible({ timeout: 20_000 });
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).first().click();
  // The tier reads verified for trading, in this first session: on the Trade door and in the account menu.
  await page.goto('/trade');
  const access = page.getByTestId('trade-access');
  await expect(access).toHaveAttribute('data-state', 'verified');
  await expect(access.getByText('Verified to trade', { exact: true })).toBeVisible();
  await expect(access.getByText('Verify to trade')).toHaveCount(0);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByTestId('account-summary')).toContainText(/Verification: .*trading/i);
  await page.keyboard.press('Escape');
  await venueStatus(who);
  await page.goto(deskPath(DESK_SYMBOL));
  await connectWallet(page, wallet);
  const intent = await deskAccepts(page, { who, wallet, key });
  expect(signIns).toEqual([]);

  // A sanctions hit: another TEST person whose name, date of birth and country are on the stack's TEST list is held behind
  // a neutral "under review" that never mentions screening; the sheet ends there and the desk keeps refusing.
  const hitContext = await browser.newContext();
  try {
    const hitPage = await hitContext.newPage();
    const listed = person('jh');
    await reachAboutYou(hitPage, listed);
    await aboutYou(hitPage, listed, LISTED);
    await backOnTheDesk(hitPage);
    await hitPage.goto('/verification');
    await expect(hitPage.getByText(/under review/i).first()).toBeVisible();
    await expect(hitPage.locator('main')).not.toContainText(/screen|sanction|watch ?list|list match/i);
    await hitPage.goto('/trade');
    await expect(hitPage.getByTestId('trade-access')).not.toHaveAttribute('data-state', 'verified');
    // With a TEST wallet connected, so the closed Buy is the refusal and never a missing wallet.
    const hitWallet = await installTestWallet(hitPage, { chainId: CHAIN_ID, privateKey: testWalletKey(), rpcUrl: testChain().gateUrl });
    await openDesk(hitPage, listed, DESK_SYMBOL);
    await connectWallet(hitPage, hitWallet);
    await hitPage.locator('[role=tab]', { hasText: /^Limit$/ }).click();
    await hitPage.getByRole('textbox', { name: 'Price' }).first().fill('1000');
    await hitPage.getByRole('textbox', { name: 'Amount' }).first().fill('0.001');
    await expect(hitPage.getByRole('button', { name: 'Buy BTC' })).toBeDisabled();
    // The desk's refusal reads "under review" instead of the way to "About you" (#2), and never says why.
    await expect(hitPage.getByTestId('if-desk')).toHaveAttribute('data-access', 'review');
    await expect(hitPage.locator('#dk-reason-buy')).toContainText('Your account is under review');
    await expect(hitPage.locator('#dk-reason-buy')).toContainText('Orders wait until the review is done. Nothing was sent.');
    await expect(hitPage.locator('#dk-reason-buy').getByRole('link', { name: 'Verify now', exact: true })).toHaveCount(0);
    await expect(hitPage.locator('#dk-reason-buy')).not.toContainText(/screen|sanction/i);
    // The hold, not the empty venue account, is what refuses: the desk shows no money-check refusal, and our place door
    // refuses this person's same order before it is ever signed or sent to the venue, which the verified person's passes.
    await expect(hitPage.locator('#dk-reason-buy')).not.toBeEmpty();
    await expect(hitPage.getByTestId('venue-ticket-short')).toHaveCount(0);
    const hitOwner = hitWallet.address.toLowerCase();
    const hold = await placeThroughDoor(await api(listed), hitOwner, intent);
    // The trading level the hold keeps this person below: 403 PermissionDenied `denied.kyc_required`, before any typed data.
    expect(hold.prepared.status, JSON.stringify(hold.prepared.body).slice(0, 400)).toBe(403);
    expect(hold.prepared.body).toMatchObject({ code: 'PermissionDenied', intafacedCode: 'denied.kyc_required' });
    expect(hold.prepared.body.prepared).toBeUndefined();
    expect(hold.sent).toBeNull();
  } finally {
    await hitContext.close();
  }

  // With the owner's sanctions list blank, the check refuses kyc.screening_list_unset and clears nothing.
  await restartService('identity', { LOCAL_STACK_IDENTITY_SANCTIONS_LIST: 'off' });
  const blankContext = await browser.newContext();
  try {
    const blankPage = await blankContext.newPage();
    const other = person('jb');
    await reachAboutYou(blankPage, other);
    const finished = blankPage.waitForResponse((r) => r.url().includes('auth.signUpFinish'));
    await aboutYou(blankPage, other);
    expect((await (await finished).json()).result.data.trading).toEqual({ state: 'not_run', code: 'kyc.screening_list_unset' });
    await backOnTheDesk(blankPage);
    // Asked again from Verification, the check refuses with the same typed code, in words.
    await blankPage.goto('/verification');
    const answered = blankPage.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/api\/identity\//.test(r.url()) && /tradingChecks\.run/i.test(r.url()),
    );
    // The checks open from the Trading row in Capabilities, one tap away, in their own sheet; the sheet is what asks,
    // so no ID, selfie or vendor is asked there.
    await blankPage.getByTestId('verification__trading-row').getByRole('button').click();
    await runChecks(blankPage.getByRole('dialog', { name: 'Trading', exact: true }), {
      legalName: `TEST Trader ${other.handle}`,
      country: 'DE',
    });
    expect(JSON.stringify(await (await answered).json())).toContain('kyc.screening_list_unset');
    await expect(blankPage.locator('[data-code="kyc.screening_list_unset"]')).toBeVisible();
    await blankPage.goto('/trade');
    await expect(blankPage.getByTestId('trade-access')).toHaveAttribute('data-state', 'verify');
  } finally {
    await blankContext.close();
    await restartService('identity', { LOCAL_STACK_IDENTITY_SANCTIONS_LIST: undefined });
  }
});

/**
 * One order through our place door by API, as `session`: prepare it for `owner`, sign the venue's typed data with the run's
 * TEST wallet key, and submit it. A refused prepare is returned with `sent` null: nothing was signed or sent.
 */
async function placeThroughDoor(session, owner, intent, key = personKey()) {
  const prepared = await session.post('/api/v1/venue/prepare', {
    owner,
    signer: { role: 'owner', address: owner },
    intent,
    actionKey: null,
    stepUpApprovalId: null,
  });
  if (prepared.status !== 200) return { prepared, sent: null };
  const p = prepared.body.prepared;
  const t = p.typedData;
  const signature = await privateKeyToAccount(key).signTypedData({
    domain: t.domain,
    types: t.types,
    primaryType: t.primaryType,
    message: t.message,
  });
  const sent = await session.post('/api/v1/venue/submit', {
    actionKey: prepared.body.actionKey,
    signature: { digest: p.digest, signature, signedBy: owner },
  });
  return { prepared, sent };
}

/** The run's one TEST wallet key, kept in the run file (mode 600), made on first use. */
function personKey() {
  let { walletKey } = run.read();
  if (!walletKey) {
    walletKey = testWalletKey();
    run.write({ walletKey });
  }
  return walletKey;
}

/** The person's TEST wallet in `page`: the run's one TEST key, on the TEST chain. */
async function personWallet(page) {
  return installTestWallet(page, { chainId: CHAIN_ID, privateKey: personKey(), rpcUrl: testChain().gateUrl });
}

/** The TEST USD #4 deposits, in the row's own words: TEST 1,000 USDC. */
const DEPOSIT = '1000';
/** What one `local-test-chain.mjs fund <address> venue` gives in TEST USD (seed-test-chain.ts VENUE_FUNDING, intafaced#7666). */
const VENUE_FUNDING = '100';
/** The ERC-20 Transfer(address,address,uint256) event's topic. */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** The venue desk for BTC/USDC with the person's TEST wallet connected; returns the wallet and the venue-account panel. */
async function venueDesk(page, { signedIn = false } = {}) {
  const wallet = await personWallet(page);
  if (signedIn) {
    // This browser is already signed in (with a second factor, which openDesk's sign-in cannot give).
    await page.goto(deskPath(DESK_SYMBOL));
    await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeVisible();
  } else await openDesk(page, account(), DESK_SYMBOL);
  const panel = await connectWallet(page, wallet);
  return { wallet, owner: wallet.address.toLowerCase(), panel };
}

/** Connects `wallet` on the open venue desk's venue-account panel, and waits for the panel to show its address. */
async function connectWallet(page, wallet) {
  const panel = venuePanel(page);
  await expect(panel).toBeVisible();
  const shown = wallet.address.toLowerCase();
  await connectWhenAsked(page, panel.getByText(shown), panel);
  await expect(panel).toContainText(shown);
  return panel;
}

/**
 * The limit form on the venue desk, filled and reviewed: as desk.mjs `reviewLimit`, but the review's figures come from
 * the venue's own preview (POST /api/v1/venue/preview), never our engine's.
 */
async function venueReviewLimit(page, side, price, amount) {
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  // The ticket shows one side at a time, as the perps desk does: choose it, then fill that side's form.
  await page
    .getByTestId('dk-order')
    .getByRole('group', { name: 'Buy or sell' })
    .getByRole('button', { name: side === 'buy' ? 'Buy' : 'Sell', exact: true })
    .click();
  const form = page.locator(`form[data-testid="dk-form"][data-side="${side}"]`);
  await form.getByRole('textbox', { name: 'Price' }).fill(price);
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview' && r.request().method() === 'POST');
  await form.getByRole('textbox', { name: 'Amount' }).fill(amount);
  expect((await answer).status()).toBe(200);
  await form.getByRole('button', { name: side === 'buy' ? 'Buy BTC' : 'Sell BTC' }).click();
  const review = reviewSheet(page);
  await expect(review).toBeVisible();
  return review;
}

/**
 * The app's own "Check before you sign" sheet, which comes before every wallet prompt (WalletProvider.sign), answered
 * with "Continue in wallet": only then is the wallet asked.
 */
async function continueInWallet(page) {
  const sheet = page.getByRole('dialog', { name: 'Check before you sign' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Continue in wallet' }).click();
  await expect(sheet).toHaveCount(0);
}

/** The desk's venue-account panel: the person's own venue balances, as the venue reports them. */
const venuePanel = (page) => page.getByRole('region', { name: /venue account/i });

/** The figure the panel lists next to `label` (its dt/dd pair). */
const listed = (scope, label) => scope.locator('dt', { hasText: label }).first().locator('xpath=following-sibling::dd[1]');

/** Waits until the panel shows the venue's own USDC figures for `owner`, unit for unit; returns the venue's read. */
async function panelEqualsVenue(page, who, owner) {
  const panel = venuePanel(page);
  let venue;
  await expect(async () => {
    venue = await venueBalance(who, owner, 'USDC');
    expect(shownUnits(await listed(panel, /^Free$/).innerText()), 'free').toBe(wireUnits(venue.free));
    expect(shownUnits(await listed(panel, /^Used$/).innerText()), 'used').toBe(wireUnits(venue.locked));
    await expect(listed(panel, /^As of$/)).toHaveText(/\d{1,2}:\d{2}/, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  return venue;
}

/** Our ledger's view of this account, every asset, for the steps that say the ledger posts nothing. */
async function ledgerOf(who) {
  return (await api(who)).balances();
}

test(`${J} #4 connects a wallet and deposits TEST 1,000 USDC into the venue account, signing in the wallet; a replay adds nothing and the ledger posts nothing`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const who = account();
  await venueStatus(who);
  const ledgerBefore = await ledgerOf(who);
  // The Starts line's TEST wallet holding TEST USDC: the stack's TEST chain gives it TEST ETH for gas and TEST USD, as
  // many times as it takes to hold the 1,000 deposited (each call gives VENUE_FUNDING).
  const address = privateKeyToAccount(personKey()).address;
  for (let held = 0n; held < toUnits(DEPOSIT); held += toUnits(VENUE_FUNDING)) fundOnTestChain(address, 'venue');
  const { wallet, owner, panel } = await venueDesk(page);
  run.write({ owner });
  expect(toUnits((await venueBalance(who, owner, 'USDC')).total)).toBe(0n);
  // Deposits from the wallet into the venue account: the wallet is asked, and it signs.
  const asked = wallet.requests.length + wallet.sends.length;
  await panel.getByRole('button', { name: /^Deposit/ }).click();
  const deposit = page.getByRole('dialog', { name: /deposit/i });
  await deposit.getByRole('textbox', { name: /^Amount/ }).fill(DEPOSIT);
  await expect(deposit).toContainText('USDC');
  await deposit
    .getByRole('button', { name: /deposit|sign/i })
    .last()
    .click();
  await continueInWallet(page);
  await expect.poll(() => wallet.requests.length + wallet.sends.length, { timeout: 30_000 }).toBeGreaterThan(asked);
  // The venue credits 1,000 USDC: free 1,000, used 0, and the desk shows the venue's figures with its as-of time.
  await expect.poll(async () => (await venueBalance(who, owner, 'USDC')).free, { timeout: 120_000 }).toMatch(/^1000(\.0+)?$/);
  const venue = await panelEqualsVenue(page, who, owner);
  expect(wireUnits(venue.free)).toBe(toUnits(DEPOSIT));
  expect(wireUnits(venue.locked)).toBe(0n);
  // The same deposit event replayed: the venue keys a chain deposit by its transfer log, `<chainId>:<txHash>:<logIndex>`
  // (venueDepositRef, packages/venue-contracts), so the same log, credited again, adds nothing.
  const transfer = wallet.sends.at(-1)?.hash;
  expect(transfer, 'the wallet sent the deposit as a chain transfer').toMatch(/^0x[0-9a-f]{64}$/);
  const described = await fetch(`${TEST_VENUE}/venue`, { signal: AbortSignal.timeout(10_000) });
  expect(described.status).toBe(200);
  const {
    venue: { id: venueId },
    deposit: route,
  } = await described.json();
  expect(route, 'the TEST venue names its deposit route').toMatchObject({ chainId: CHAIN_ID, asset: 'USDC' });
  const receipt = await createPublicClient({ transport: http(testChain().gateUrl) }).waitForTransactionReceipt({ hash: transfer });
  expect(receipt.status).toBe('success');
  const logs = receipt.logs.filter(
    (l) =>
      l.address.toLowerCase() === route.token.toLowerCase() &&
      l.topics[0] === TRANSFER_TOPIC &&
      l.topics[1]?.toLowerCase() === pad(owner).toLowerCase() &&
      l.topics[2]?.toLowerCase() === pad(route.address).toLowerCase(),
  );
  expect(logs, 'the transfer holds one TEST USD transfer from the wallet to the venue').toHaveLength(1);
  const replay = await testVenue('/test/deposit', {
    account: { venueId, owner, subAccount: null },
    asset: 'USDC',
    amount: DEPOSIT,
    depositRef: `${route.chainId}:${transfer.toLowerCase()}:${logs[0].logIndex}`,
  });
  expect(replay.status, JSON.stringify(replay.body)).toBe(200);
  expect(replay.body.credited, 'the replayed deposit is not credited again').toBe(false);
  await page.reload();
  const after = await panelEqualsVenue(page, who, owner);
  expect(wireUnits(after.free)).toBe(toUnits(DEPOSIT));
  // The ledger posts nothing: INTAFACED holds none of it.
  expect(await ledgerOf(who)).toEqual(ledgerBefore);
});

test(`${J} #5 opens /trade/spot/BTC-USDC: ticker, book, chart, tape, the fee line, the trading-mode line, and positions not applicable`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const who = account();
  const status = await venueStatus(who);
  // The Starts line's other TEST trader trades on the venue: it sells a little into the best bid, so the venue has a
  // print of its own to show on the tape, the ticker and the chart (a TEST trade between TEST accounts; none of ours).
  const trader = await otherVenueTrader({ BTC: '0.01' });
  const { bid: atBid } = await venueBook(VENUE_SPOT);
  await trader.place({
    symbol: VENUE_SPOT,
    side: 'sell',
    amount: '0.001',
    price: fromUnits(atBid),
    timeInForce: 'IOC',
    key: `order:test-printer:${trader.owner}:5`,
  });

  await venueDesk(page);
  await expect(page).toHaveURL(new RegExp(`${VENUE_DESK}$`));
  await expect(page.getByTestId('if-desk')).toHaveAttribute('data-market', VENUE_SPOT);
  await expect(page.getByTestId('venue-header')).toContainText(`${VENUE_SPOT} spot`);
  const market = page.getByTestId('venue-market');
  // Spot opens in the Summit workspace: the prices are in the strip on top, and the chart's own book and tape start shut.
  const strip = page.getByTestId('venue-ticker');
  await page.getByTestId('venue-book-tape-toggle').click();
  // The venue's own reads, on loopback, never the door the desk uses.
  const prints = async (limit) => {
    const { status: code, body } = await testVenue('/trades', { symbol: VENUE_SPOT, limit });
    expect(code, JSON.stringify(body).slice(0, 300)).toBe(200);
    return body.value;
  };
  // The ticker: the last price is the venue's newest print, and best bid and ask are the venue's whole-book best.
  await expect(async () => {
    const [newest] = await prints(1);
    expect(newest, 'the venue has a print').toBeTruthy();
    const last = strip.getByTestId('venue-last');
    await expect(last).toHaveAttribute('data-trade-id', newest.tradeId, { timeout: 1_000 });
    expect(shownUnits(await last.innerText())).toBe(wireUnits(newest.price));
    const { bid, ask } = await venueBook(VENUE_SPOT);
    expect(shownUnits(await strip.getByTestId('venue-best-bid').innerText()), 'best bid').toBe(bid);
    expect(shownUnits(await strip.getByTestId('venue-best-ask').innerText()), 'best ask').toBe(ask);
    // The venue's as-of time, on the person's clock ("Today, 17:33").
    await expect(strip.getByTestId('venue-market-as-of')).toHaveText(/^(Today|Yesterday|\d{1,2} [A-Z][a-z]{2}( \d{4})?), \d{2}:\d{2}/, {
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });
  // The book: every level drawn, both sides, is the venue's own level at that place, price and size.
  await expect(async () => {
    const { status: code, body } = await testVenue('/book', { symbol: VENUE_SPOT, depth: 10 });
    expect(code).toBe(200);
    for (const [side, levels] of [
      ['bid', body.value.bids],
      ['ask', [...body.value.asks].reverse()],
    ]) {
      expect(levels.length, `the venue rests ${side}s`).toBeGreaterThan(0);
      const rows = market.locator(`[data-testid=venue-book-row][data-side=${side}]`);
      await expect(rows).toHaveCount(levels.length, { timeout: 1_000 });
      for (const [i, level] of levels.entries()) {
        expect(shownUnits(await rows.nth(i).getByTestId('venue-book-price').innerText()), `${side} ${i} price`).toBe(
          wireUnits(level.price),
        );
        expect(shownUnits(await rows.nth(i).getByTestId('venue-book-amount').innerText()), `${side} ${i} size`).toBe(
          wireUnits(level.amount),
        );
      }
    }
  }).toPass({ timeout: 30_000 });
  // The chart draws the venue's candles: on 15m, its legend's close is the close of the venue's newest 15m candle.
  await market.getByTestId('perps-chart-interval').click();
  await page.getByTestId('perps-chart-interval-15m').click();
  await page.mouse.move(0, 0);
  await expect(market.getByTestId('venue-chart').locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    const { status: code, body } = await testVenue('/candles', { symbol: VENUE_SPOT, interval: '15m', limit: 3 });
    expect(code).toBe(200);
    expect(body.value.length, JSON.stringify(body).slice(0, 200)).toBeGreaterThan(0);
    const close = market.getByTestId('pc-legend').getByTestId('pc-ohlc').nth(3).locator('b');
    expect(shownUnits(await close.innerText())).toBe(wireUnits(body.value.at(-1).closePrice));
  }).toPass({ timeout: 60_000 });
  // The tape: the venue's newest prints, newest first, each row the venue's print by id, price and size.
  await market.locator('[role=tab]', { hasText: /^Last trades$/ }).click();
  await expect(async () => {
    const venue = await prints(30);
    const rows = market.getByTestId('venue-tape-row');
    await expect(rows).toHaveCount(venue.length, { timeout: 1_000 });
    for (const [i, print] of venue.slice(0, 5).entries()) {
      await expect(rows.nth(i)).toHaveAttribute('data-trade-id', print.tradeId, { timeout: 1_000 });
      expect(shownUnits(await rows.nth(i).getByTestId('venue-tape-price').innerText())).toBe(wireUnits(print.price));
      expect(shownUnits(await rows.nth(i).getByTestId('venue-tape-amount').innerText())).toBe(wireUnits(print.amount));
    }
  }).toPass({ timeout: 30_000 });
  // The fee line: the venue's own maker and taker fees on the market (or its Tier 0 spot rate when it charges by tier), and our builder fee on a sell, none on a buy.
  const { body: listed } = await testVenue('/markets', {});
  const spot = listed.value.find((m) => m.symbol === VENUE_SPOT);
  let expectedFees = spot?.makerFeeBps?.known && spot?.takerFeeBps?.known ? spot : null;
  if (!expectedFees) {
    const { body: feeStatus } = await testVenue('/fee-status', {});
    expect(feeStatus?.value?.ratesByTier, JSON.stringify(feeStatus).slice(0, 300)).toBe(true);
    expectedFees = feeStatus.value.schedule?.tiers?.[0]?.spot ?? null;
  }
  expect(expectedFees?.makerFeeBps?.known && expectedFees?.takerFeeBps?.known, JSON.stringify(spot).slice(0, 300)).toBe(true);
  const fees = page.getByTestId('venue-fee-line');
  await expect(fees).toContainText(`Fees on ${VENUE_SPOT}: maker `);
  await expect.poll(async () => /maker ([\d.]+) bps, taker ([\d.]+) bps/.test(await fees.innerText()), { timeout: 20_000 }).toBe(true);
  const [, maker, taker] = /maker ([\d.]+) bps, taker ([\d.]+) bps/.exec(await fees.innerText()) ?? [];
  expect(toUnits(maker ?? 'x'), 'maker bps').toBe(wireUnits(expectedFees.makerFeeBps.value));
  expect(toUnits(taker ?? 'x'), 'taker bps').toBe(wireUnits(expectedFees.takerFeeBps.value));
  await expect(fees).toContainText(
    status.builder
      ? `our builder fee on a sell: ${status.builder.feeBps} bps; a buy carries none`
      : 'our builder fee on a sell: not published',
  );
  // The trading-mode line: the person's own account on the venue, INTAFACED holding none of it, and who signs as the venue's
  // status says: a session key signs orders where the wallet cannot sign on the venue's network, else the wallet.
  await expect(page.getByTestId('venue-trading-mode')).toHaveText(
    status.tradesSignedBy === 'session_key'
      ? `Trading mode: Your own account on ${status.venue.displayName}. A trading session key made on this device signs your orders, cancels and closes; your wallet signs its approval and every withdrawal. INTAFACED holds none of your funds.`
      : `Trading mode: Your own account on ${status.venue.displayName}. Your wallet signs every order, cancel and withdrawal; INTAFACED holds none of your funds.`,
  );
  // The positions tab reads that cash spot holds balances, not positions.
  await page
    .getByTestId('venue-bottom')
    .locator('[role=tab]', { hasText: /^Positions$/ })
    .click();
  await expect(page.getByTestId('venue-positions-na')).toHaveText('Not applicable: cash spot holds balances, not positions');
});

/** #6's buy, in the row's own words: TEST 0.1 BTC. */
const VENUE_BUY = '0.1';

/** A TEST top-up by the venue's TEST deposit control (never our ledger): a 0.1 BTC buy locks more than #4's 1,000. */
const VENUE_TOP_UP = '6000';

/**
 * One tick above the venue's best bid: a buy there rests, and is first in line for a crossing sell. The best bid and ask
 * are the venue's whole book, every account's resting orders, not only its seeded makers': a bid another file's TEST
 * trader left resting above the makers' (J-campaigns-03 leaves one at 59990) would otherwise sit ahead of this buy and
 * take #8's sell (#8380).
 */
async function venueTopBid() {
  const { body } = await testVenue('/markets', {});
  const market = body.value.find((m) => m.symbol === VENUE_SPOT);
  expect(market, JSON.stringify(body).slice(0, 300)).toBeTruthy();
  const book = await testVenue('/book', { symbol: VENUE_SPOT, depth: 1 });
  expect(book.status, JSON.stringify(book.body).slice(0, 300)).toBe(200);
  const [top] = book.body.value.bids;
  const [low] = book.body.value.asks;
  expect(top && low, `the TEST venue has a two-sided book on ${VENUE_SPOT}`).toBeTruthy();
  const bid = toUnits(top.price);
  const ask = toUnits(low.price);
  const price = bid + toUnits(market.tickSize);
  expect(price < ask, `no room between bid ${fromUnits(bid)} and ask ${fromUnits(ask)}`).toBe(true);
  return fromUnits(price);
}

test(`${J} #6 types a limit buy of TEST 0.1 BTC and reviews: the venue's lock, the venue's fee, our builder fee as its own line reading none, maker, time in force, the client id held for retry, no builder-fee approval`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const who = account();
  const { owner } = run.read();
  expect(owner, '#4 connected a wallet').toBeTruthy();
  const top = await testVenue('/test/deposit', {
    account: { venueId: await testVenueId(), owner, subAccount: null },
    asset: 'USDC',
    amount: VENUE_TOP_UP,
    depositRef: `test-top-up:${owner}:${VENUE_TOP_UP}`,
  });
  expect(top.status, JSON.stringify(top.body)).toBe(200);
  const { wallet } = await venueDesk(page);
  await panelEqualsVenue(page, who, owner);
  const price = await venueTopBid();
  const previews = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/venue/preview') previews.push(r.postDataJSON());
  });
  const asked = wallet.requests.length;
  const review = await venueReviewLimit(page, 'buy', price, VENUE_BUY);
  // The figures are the venue's own preview of this order, line for line.
  expect(previews.length, 'the review asks the venue for its preview').toBeGreaterThan(0);
  const sent = previews.at(-1);
  expect(sent.owner).toBe(owner);
  expect(sent.intent).toMatchObject({ kind: 'place_order', symbol: VENUE_SPOT, side: 'buy', type: 'limit', timeInForce: 'GTC' });
  expect(toUnits(sent.intent.amount)).toBe(toUnits(VENUE_BUY));
  expect(toUnits(sent.intent.price)).toBe(toUnits(price));
  // The same order asked of the TEST venue itself, not through our door.
  const venue = { venueId: await testVenueId(), owner: owner.toLowerCase(), subAccount: null };
  const { status, body: preview } = await testVenue('/preview', { account: venue, intent: sent.intent });
  expect(status, JSON.stringify(preview).slice(0, 300)).toBe(200);
  const lock = listed(review, /lock/i);
  await expect(lock).toContainText(preview.value.lock.asset);
  await expect.poll(async () => shownUnits(await lock.innerText())).toBe(wireUnits(preview.value.lock.amount));
  const venueFee = listed(review, /venue.?s fee/i);
  expect(preview.value.venueFee.known).toBe(true);
  await expect.poll(async () => shownUnits(await venueFee.innerText())).toBe(wireUnits(preview.value.venueFee.value.amount));
  // Our builder fee is its own line and reads none: the venue charges builder fees only in the quote asset.
  expect(preview.value.builderFee).toMatchObject({ known: true });
  expect(wireUnits(preview.value.builderFee.value.amount)).toBe(0n);
  await expect(listed(review, /builder fee/i)).toHaveText(/none/i);
  await expect(listed(review, 'Fee role')).toContainText('Maker');
  expect(preview.value.role).toBe('maker');
  await expect(listed(review, 'Time in force')).toHaveText('Good till cancelled');
  // The client id, held for retry: the same id after the review is closed and the same order reviewed again.
  const id = await review.getByTestId('client-order-id').getAttribute('data-order-key');
  expect(id).toMatch(/^\S+$/);
  expect(sent.intent.clientOrderKey.endsWith(id), `${sent.intent.clientOrderKey} names ${id}`).toBe(true);
  // The review says it in plain words; the key, with the wallet address in it, is never on screen.
  await expect(review.getByTestId('client-order-id')).toHaveText('Held under one order id: a retry can’t place it twice');
  await expect(review).not.toContainText(sent.intent.clientOrderKey);
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(reviewSheet(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Buy BTC' }).click();
  await expect(reviewSheet(page).getByTestId('client-order-id')).toHaveAttribute('data-order-key', id);
  // No builder-fee approval is asked for an order that carries no builder fee, and the review signs nothing.
  await expect(page.getByText(/approve (our |the )?builder fee/i)).toHaveCount(0);
  expect(wallet.requests.length).toBe(asked);
  await reviewSheet(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  run.write({ venueBuy: { price, id } });
});

test(`${J} #7 confirms and signs: the order rests on the venue, shows Open, and the locked amount equals the venue's`, async ({ page }) => {
  const who = account();
  const { owner, venueBuy } = run.read();
  expect(venueBuy, '#6 reviewed the buy').toBeTruthy();
  const { wallet } = await venueDesk(page);
  const price = await venueTopBid();
  await venueReviewLimit(page, 'buy', price, VENUE_BUY);
  const asked = wallet.requests.length;
  await confirm(page, 'buy');
  await continueInWallet(page);
  // The wallet signs the order once.
  await expect.poll(() => wallet.requests.length, { timeout: 20_000 }).toBe(asked + 1);
  expect(wallet.requests.at(-1).method).toBe('eth_signTypedData_v4');
  // It rests on the venue.
  await expect.poll(async () => (await venueOpenOrders(who, owner)).length, { timeout: 20_000 }).toBe(1);
  const [order] = await venueOpenOrders(who, owner);
  expect(order).toMatchObject({ symbol: VENUE_SPOT, side: 'buy', type: 'limit', status: 'open' });
  expect(toUnits(order.amount)).toBe(toUnits(VENUE_BUY));
  expect(toUnits(order.price)).toBe(toUnits(price));
  // Open in the Open orders tab, with the venue's lock.
  await page.locator('[role=tab]', { hasText: 'Open orders' }).click();
  const row = page.getByTestId('venue-open-orders').locator('tr', { hasText: Number(price).toLocaleString('en-US') });
  await expect(row).toContainText('Open');
  const heads = (await row.locator('xpath=ancestor::table//th').allInnerTexts()).map((h) => h.trim());
  const cells = await row.locator('td').allInnerTexts();
  const at = heads.findIndex((h) => /^(Locked|Held)$/.test(h));
  expect(at, heads.join(' | ')).toBeGreaterThanOrEqual(0);
  expect(shownUnits(cells[at])).toBe(wireUnits(order.locked));
  // The venue's used balance is that lock, and the panel shows it.
  const venue = await panelEqualsVenue(page, who, owner);
  expect(wireUnits(venue.locked)).toBe(wireUnits(order.locked));
  run.write({ venueBuy: { price, clientOrderId: order.venueClientOrderId } });
});

test(`${J} #8 a TEST sell on the venue fills it: price, size, the venue's fee, no builder fee, maker, read from the venue; the venue balances move by the fill`, async ({
  page,
  stepPicture,
}) => {
  const who = account();
  const { owner, venueBuy } = run.read();
  expect(venueBuy?.clientOrderId, '#7 placed the buy').toBeTruthy();
  const before = { usdc: await venueBalance(who, owner, 'USDC'), btc: await venueBalance(who, owner, 'BTC') };
  const since = new Date(Date.now() - 1_000);
  // Another TEST trader on the venue sells into the bid.
  const seller = await otherVenueTrader({ BTC: VENUE_BUY });
  await seller.place({
    symbol: VENUE_SPOT,
    side: 'sell',
    amount: VENUE_BUY,
    price: venueBuy.price,
    timeInForce: 'IOC',
    key: `order:test-seller:${owner}:8`,
  });
  await expect.poll(async () => (await venueOrder(who, owner, venueBuy.clientOrderId))?.status, { timeout: 20_000 }).toBe('filled');
  const fills = (await venueFills(who, owner, since)).filter((f) => f.venueClientOrderId === venueBuy.clientOrderId);
  expect(fills.length).toBeGreaterThan(0);
  const filled = fills.reduce((s, f) => s + wireUnits(f.amount), 0n);
  expect(filled).toBe(toUnits(VENUE_BUY));
  for (const f of fills) {
    expect(f).toMatchObject({ side: 'buy', role: 'maker' });
    expect(wireUnits(f.price)).toBe(toUnits(venueBuy.price));
    expect(wireUnits(f.builderFee), 'no builder fee on a spot buy').toBe(0n);
  }
  // The desk shows the fill as the venue reports it.
  await venueDesk(page);
  await page
    .locator('[role=tab]', { hasText: /^(Order history|Trade history|Fills)$/ })
    .first()
    .click();
  // The fill's row in that tab's own table: the desk's Recent orders panel lists the same order, Filled, with no fee role.
  const row = page
    .getByTestId('venue-fills')
    .locator('tr', { hasText: Number(venueBuy.price).toLocaleString('en-US') })
    .filter({ hasText: 'Buy' })
    .first();
  await expect(row).toContainText('Maker');
  const heads = (await row.locator('xpath=ancestor::table//th').allInnerTexts()).map((h) => h.trim());
  const cells = await row.locator('td').allInnerTexts();
  const col = (name) => {
    const i = heads.findIndex((h) => name.test(h));
    expect(i, `${name} in ${heads.join(' | ')}`).toBeGreaterThanOrEqual(0);
    return cells[i];
  };
  expect(shownUnits(col(/^Price$/))).toBe(toUnits(venueBuy.price));
  expect(shownUnits(col(/^(Amount|Size|Filled)$/))).toBe(filled);
  expect(shownUnits(col(/venue.?s fee|^Fee$/i))).toBe(fills.reduce((s, f) => s + wireUnits(f.venueFee), 0n));
  // Exactly zero, not merely a number that starts with 0: the venue's own 1 bp maker fee on this 0.1 BTC buy would pass that.
  expect(shownUnits(col(/builder fee/i)), 'no builder fee on this buy').toBe(0n);
  // Filled on the desk, read by this order's own client id: its Trade history rows are exactly the venue's fills of it,
  // each a Buy as Maker at the order's price, adding up to the whole order; and its order row reads Filled.
  const history = page.getByTestId('venue-fills');
  const own = history.locator(`tr[data-client-order-id="${venueBuy.clientOrderId}"]`);
  await expect(own).toHaveCount(fills.length);
  expect((await own.evaluateAll((rows) => rows.map((r) => r.getAttribute('data-fill')))).sort()).toEqual(fills.map((f) => f.fillId).sort());
  let shownFilled = 0n;
  for (let i = 0; i < fills.length; i++) {
    const r = own.nth(i);
    await expect(r).toContainText('Buy');
    await expect(r.locator('[data-cell="role"]')).toHaveText('Maker');
    await expect
      .poll(async () => shownUnits(await r.locator('[data-cell="builder-fee"]').innerText()), 'no builder fee on this buy')
      .toBe(0n);
    await expect.poll(async () => shownUnits(await r.locator('[data-cell="price"]').innerText())).toBe(toUnits(venueBuy.price));
    shownFilled += shownUnits(await r.locator('[data-cell="amount"]').innerText());
  }
  expect(shownFilled, 'the desk shows the whole order filled').toBe(toUnits(VENUE_BUY));
  await page
    .locator('[role=tab]', { hasText: /^Open orders$/ })
    .first()
    .click();
  // Open orders lists it no more; Trade history lists the order the desk placed as the venue reads it: Filled, all
  // of it, nothing locked, nothing to cancel.
  await expect(page.getByTestId('venue-open-orders').locator(`tr[data-client-order-id="${venueBuy.clientOrderId}"]`)).toHaveCount(0, {
    timeout: 15_000,
  });
  await page.getByRole('tab', { name: 'Trade history', exact: true }).click();
  const orderRow = page.getByTestId('venue-finished-orders').locator(`tr[data-client-order-id="${venueBuy.clientOrderId}"]`);
  await expect(orderRow.locator('[data-cell="status"]')).toHaveText('Filled', { timeout: 15_000 });
  await expect.poll(async () => shownUnits(await orderRow.locator('[data-cell="filled"]').innerText())).toBe(toUnits(VENUE_BUY));
  await expect.poll(async () => shownUnits(await orderRow.locator('[data-cell="locked"]').innerText())).toBe(0n);
  await expect(orderRow.getByRole('button')).toHaveCount(0);
  // The venue balances moved by the fill: BTC up by what was bought (less a fee taken in BTC), USDC's lock spent.
  const after = { usdc: await venueBalance(who, owner, 'USDC'), btc: await venueBalance(who, owner, 'BTC') };
  const feeIn = (asset) => fills.filter((f) => f.feeAsset === asset).reduce((s, f) => s + wireUnits(f.venueFee), 0n);
  const cost = fills.reduce((s, f) => s + (wireUnits(f.price) * wireUnits(f.amount)) / toUnits('1'), 0n);
  expect(wireUnits(after.btc.total) - wireUnits(before.btc.total)).toBe(filled - feeIn('BTC'));
  expect(wireUnits(before.usdc.total) - wireUnits(after.usdc.total)).toBe(cost + feeIn('USDC'));
  expect(wireUnits(after.usdc.locked)).toBe(0n);
  await panelEqualsVenue(page, who, owner);
  // The step's picture. At 1440 wide each desk panel scrolls inside its own box and the page never does, so a whole-page
  // picture shows only what each box shows: Trade history in the last column's quarter, cut after its Price column, and
  // the venue account panel cut after the wallet's address. At a phone's width the desk stacks its panels, each whole, and
  // the Positions part holds Trade history, the recent orders and the venue account one under another, each fill a block
  // of labelled figures, so one picture shows the order Filled, the fill's price, size, role and both fees, and the
  // balances. This test's own page: the window is not kept for the next step.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Positions', exact: true }).click();
  const fill = own.first();
  for (const cell of ['price', 'amount', 'role', 'venue-fee', 'builder-fee'])
    await expect(fill.locator(`[data-cell="${cell}"]`)).toBeVisible();
  await expect(orderRow.locator('[data-cell="status"]')).toBeVisible();
  await expect(listed(venuePanel(page), /^Free$/)).toBeVisible();
  await stepPicture();
});

test(`${J} #9 places a market buy: it fills on the venue inside its slippage limit and nothing stays locked`, async ({ page }) => {
  const who = account();
  const { owner } = run.read();
  const since = new Date(Date.now() - 1_000);
  const { wallet } = await venueDesk(page);
  const prepares = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/venue/prepare') prepares.push(r.postDataJSON());
  });
  // The bound, fixed outside the app: the TEST venue's own best ask, read from the venue's whole book, widened
  // by the journey stack's owner price protection, TEST 50 bps (tooling/scripts/local-stack-services/trade.mjs).
  const { ask } = await venueBook(VENUE_SPOT);
  // Rounded up to the market's own tick on the venue, as a buy's worst price is.
  const { body: listed } = await testVenue('/markets', {});
  const tick = toUnits(listed.value.find((m) => m.symbol === VENUE_SPOT).tickSize);
  const bound = (((ask * (10_000n + STACK_PROTECTION_BPS)) / 10_000n + tick - 1n) / tick) * tick;
  await page.locator('[role=tab]', { hasText: /^Market$/ }).click();
  await page.getByRole('textbox', { name: 'Amount' }).first().fill('0.001');
  await page.getByRole('button', { name: 'Buy BTC' }).click();
  await expect(reviewSheet(page)).toBeVisible();
  // The review shows the worst price the order accepts, and it is inside that bound.
  const shown = shownUnits(await reviewSheet(page).locator('[data-line="worst"]').innerText());
  expect(shown <= bound, `shown worst ${fromUnits(shown)} within ${fromUnits(bound)}`).toBe(true);
  const asked = wallet.requests.length;
  await confirm(page, 'buy');
  await continueInWallet(page);
  await expect.poll(() => wallet.requests.length, { timeout: 20_000 }).toBe(asked + 1);
  const intent = prepares.at(-1)?.intent;
  expect(intent, 'the market buy was prepared for the venue').toMatchObject({
    kind: 'place_order',
    symbol: VENUE_SPOT,
    side: 'buy',
    type: 'market',
  });
  // What was sent is what the review showed; every fill is at or inside it.
  expect(toUnits(intent.price), 'the prepared worst price is the one the review showed').toBe(shown);
  const limit = shown;
  const filledAmount = async () => (await venueFills(who, owner, since)).reduce((s, f) => s + wireUnits(f.amount), 0n);
  await expect.poll(filledAmount, { timeout: 20_000 }).toBe(toUnits('0.001'));
  const fills = await venueFills(who, owner, since);
  for (const f of fills) expect(wireUnits(f.price) <= limit, `${f.price} within ${fromUnits(limit)}`).toBe(true);
  expect(fills.reduce((s, f) => s + wireUnits(f.amount), 0n)).toBe(toUnits('0.001'));
  // Nothing stays locked on the venue.
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  const usdc = await panelEqualsVenue(page, who, owner);
  expect(wireUnits(usdc.locked)).toBe(0n);
});

test(`${J} #10 rests a limit away from the market, cancels it, cancels it again: cancelled on the venue, the lock released, the repeat the same`, async ({
  page,
}) => {
  const who = account();
  const { owner } = run.read();
  const { wallet } = await venueDesk(page);
  const before = await venueBalance(who, owner, 'USDC');
  const { bid } = await venueBook(VENUE_SPOT);
  const away = fromUnits((bid / 2n / toUnits('1')) * toUnits('1'));
  await venueReviewLimit(page, 'buy', away, '0.001');
  await confirm(page, 'buy');
  await continueInWallet(page);
  await expect.poll(async () => (await venueOpenOrders(who, owner)).length, { timeout: 20_000 }).toBe(1);
  const [order] = await venueOpenOrders(who, owner);
  expect(toUnits(order.price)).toBe(toUnits(away));
  expect(wireUnits((await venueBalance(who, owner, 'USDC')).locked)).toBe(wireUnits(before.locked) + wireUnits(order.locked));
  // Cancels it from Open orders: the wallet signs the cancel, and the venue cancels the order.
  const prepared = [];
  const submits = [];
  page.on('response', async (r) => {
    if (r.request().method() !== 'POST') return;
    const where = new URL(r.url()).pathname;
    if (where === '/api/v1/venue/prepare') prepared.push({ sent: r.request().postDataJSON(), answer: await r.json().catch(() => null) });
    if (where === '/api/v1/venue/submit')
      submits.push({ sent: r.request().postDataJSON(), status: r.status(), answer: await r.json().catch(() => null) });
  });
  await page.locator('[role=tab]', { hasText: 'Open orders' }).click();
  const row = page.getByTestId('venue-open-orders').locator('tr', { hasText: Number(away).toLocaleString('en-US') });
  const asked = wallet.requests.length;
  await row.getByRole('button', { name: /^Cancel/ }).click();
  await continueInWallet(page);
  await expect.poll(async () => (await venueOrder(who, owner, order.venueClientOrderId))?.status, { timeout: 20_000 }).toBe('canceled');
  expect(wallet.requests.length).toBe(asked + 1);
  await expect(page.getByText(/cancel+ed/i).first()).toBeVisible();
  // The lock is released on the venue, and the panel shows it (a real venue's open-orders read can lag one poll after a cancel).
  await expect.poll(async () => (await venueOpenOrders(who, owner)).length, { timeout: 20_000 }).toBe(0);
  expect(wireUnits((await panelEqualsVenue(page, who, owner)).locked)).toBe(wireUnits(before.locked));
  // Cancels it again: the same cancel, by the same business key, is the same action with the same outcome; the venue's
  // record and balances do not move.
  const first = prepared.find((p) => p.sent?.intent?.kind === 'cancel_order');
  expect(first, 'the cancel was prepared for the venue').toBeTruthy();
  const repeat = await (await api(who)).post('/api/v1/venue/prepare', first.sent);
  expect(repeat.status, JSON.stringify(repeat.body).slice(0, 300)).toBe(200);
  const digestOf = (answer) => answer?.prepared?.digest ?? answer?.digest;
  expect(digestOf(first.answer), JSON.stringify(first.answer).slice(0, 300)).toMatch(/^0x[0-9a-f]{64}$/);
  expect(digestOf(repeat.body)).toBe(digestOf(first.answer));
  // The first cancel's own submit: the venue accepted it, and the order it names is canceled.
  const key = first.answer?.actionKey;
  expect(key, JSON.stringify(first.answer).slice(0, 300)).toBeTruthy();
  expect(repeat.body.actionKey).toBe(key);
  await expect.poll(() => submits.filter((s) => s.sent?.actionKey === key).length, { timeout: 20_000 }).toBe(1);
  const cancel = submits.find((s) => s.sent?.actionKey === key);
  expect(cancel.status, JSON.stringify(cancel.answer).slice(0, 300)).toBe(200);
  expect(cancel.answer?.outcome, JSON.stringify(cancel.answer).slice(0, 300)).toMatchObject({
    definite: true,
    accepted: true,
    order: { status: 'canceled' },
  });
  // Cancels it again on the desk, as the person does: Trade history lists the cancelled order, Cancelled, with Cancel again.
  // The repeat is the same action under the same business key: the desk shows the venue's first answer, the wallet is
  // not asked, nothing new is sent to the venue, and the venue's own state after it is unchanged.
  await page.getByRole('tab', { name: 'Trade history', exact: true }).click();
  const listedRow = page.getByTestId('venue-finished-orders').locator(`tr[data-client-order-id="${order.venueClientOrderId}"]`);
  await expect(listedRow.locator('[data-cell="status"]')).toHaveText('Cancelled', { timeout: 15_000 });
  const preparedBefore = prepared.length;
  const submitsBefore = submits.length;
  await listedRow.getByRole('button', { name: 'Cancel again' }).click();
  const deskOutcome = page.getByTestId('venue-bottom').getByTestId('venue-outcome');
  await expect(deskOutcome).toContainText('Cancelled on the venue; its lock is released.', { timeout: 20_000 });
  await expect(deskOutcome).toContainText('This is the same action as before');
  await expect(page.getByRole('dialog', { name: 'Check before you sign' })).toHaveCount(0);
  await expect.poll(() => prepared.length, { timeout: 20_000 }).toBeGreaterThan(preparedBefore);
  const deskRepeat = prepared.at(-1);
  expect(deskRepeat.sent?.intent, JSON.stringify(deskRepeat.sent).slice(0, 300)).toMatchObject({ kind: 'cancel_order' });
  expect(deskRepeat.answer, JSON.stringify(deskRepeat.answer).slice(0, 300)).toMatchObject({
    actionKey: key,
    reused: true,
    signed: true,
    lastOutcome: { definite: true, accepted: true, order: { status: 'canceled' } },
  });
  expect(digestOf(deskRepeat.answer)).toBe(digestOf(first.answer));
  expect(submits.length, 'the repeat sends nothing new to the venue').toBe(submitsBefore);
  expect(wallet.requests.length, 'the repeat on the desk asks the wallet nothing').toBe(asked + 1);
  expect((await venueOrder(who, owner, order.venueClientOrderId))?.status).toBe('canceled');
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  expect(wireUnits((await panelEqualsVenue(page, who, owner)).locked)).toBe(wireUnits(before.locked));
  // The second cancel is submitted: the same action, answered with the same outcome, and nothing moves.
  const again = await (await api(who)).post('/api/v1/venue/submit', cancel.sent);
  expect(again.status, JSON.stringify(again.body).slice(0, 300)).toBe(200);
  expect(again.body.actionKey).toBe(key);
  expect(again.body.outcome, JSON.stringify(again.body).slice(0, 300)).toMatchObject({
    definite: true,
    accepted: true,
    order: { status: 'canceled' },
  });
  expect(again.body.outcome.venueRef).toBe(cancel.answer.outcome.venueRef);
  expect(wallet.requests.length, 'the repeat asks the wallet nothing').toBe(asked + 1);
  expect((await venueOrder(who, owner, order.venueClientOrderId))?.status).toBe('canceled');
  expect(await venueOpenOrders(who, owner)).toHaveLength(0);
  expect(wireUnits((await venueBalance(who, owner, 'USDC')).locked)).toBe(wireUnits(before.locked));
});

/** A venue fill's quote leg (price × amount), as scaled units, as #8 works it out. */
const quoteOf = (fill) => (wireUnits(fill.price) * wireUnits(fill.amount)) / toUnits('1');

/** The BTC lots the venue's buy fills make, oldest first: amount less a BTC fee, at its quote leg plus a USDC fee. */
function venueLots(fills) {
  return fills
    .filter((f) => f.symbol === VENUE_SPOT && f.side === 'buy')
    .sort((x, y) => Date.parse(x.filledAt) - Date.parse(y.filledAt))
    .map((f) => ({
      qty: wireUnits(f.amount) - (f.feeAsset === 'BTC' ? wireUnits(f.venueFee) : 0n),
      cost: quoteOf(f) + (f.feeAsset === 'USDC' ? wireUnits(f.venueFee) : 0n),
    }));
}

/**
 * The realised result of `sells` against `lots`, FIFO (svc-tax's DEFAULT_LOT_BOOK_METHOD): their quote legs less every
 * USDC fee charged on them, less the cost of the lots used up, a part lot at its share.
 */
function realisedFifo(lots, sells) {
  let left = sells.reduce((s, f) => s + wireUnits(f.amount), 0n);
  // A sale's fee is everything the venue charged on it: its own fee and our builder fee (svc-trade README, own activity).
  const charged = (f) => wireUnits(f.venueFee) + wireUnits(f.builderFee);
  const proceeds = sells.reduce((s, f) => s + quoteOf(f) - (f.feeAsset === 'USDC' ? charged(f) : 0n), 0n);
  let used = 0n;
  for (const lot of lots) {
    if (left === 0n) break;
    const take = left < lot.qty ? left : lot.qty;
    used += take === lot.qty ? lot.cost : (lot.cost * take) / lot.qty;
    left -= take;
  }
  expect(left, 'the sale sold no more than the lots held').toBe(0n);
  return fromUnits(proceeds - used);
}

test(`${J} #11 reads the bought lot on Profit and loss, sells it, and reads the realised result`, async ({ page }) => {
  test.setTimeout(300_000);
  const who = account();
  const { owner } = run.read();
  expect(owner, '#4 connected a wallet').toBeTruthy();
  // What was bought: #8's limit buy and #9's market buy, every BTC-USDC fill of this venue account, read from the venue.
  // Nothing has been sold yet.
  const before = await venueFills(who, owner, new Date(0));
  const lots = venueLots(before);
  expect(lots.length, 'the venue holds the buys of #8 and #9').toBeGreaterThan(0);
  expect(before.filter((f) => f.symbol === VENUE_SPOT && f.side === 'sell')).toHaveLength(0);
  const btc = await venueBalance(who, owner, 'BTC');
  // The lots hold what the venue holds: every BTC of this account came from those buys.
  expect(lots.reduce((s, lot) => s + lot.qty, 0n)).toBe(wireUnits(btc.total));
  const paid = lots.reduce((s, lot) => s + lot.cost, 0n);

  // After the buy: Profit and loss shows the bought lots as open at their cost: what is left of each, its cost in
  // dollars and a number of days held (an open lot, not Sold). Together they hold the venue's BTC and cost what the
  // venue's fills paid, each row's cost rounded to the shown cent.
  // Profit and loss as svc-tax works it out for this account (the room's own read): one open BTC lot for each of the
  // venue's buy fills, each holding what that fill delivered at what it cost, bought (trade), nothing of it sold.
  const client = await api(who);
  const lotBook = async () => {
    const { status, body } = await client.get('/api/tax/trpc/lotBook');
    expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
    const book = body.result.data;
    return { book, lots: book.lots.filter((lot) => String(lot.assetId).toUpperCase() === 'BTC') };
  };
  const booked = (await lotBook()).lots;
  expect(booked.length, "a lot for each of the venue's buy fills").toBe(lots.length);
  for (const lot of booked) {
    expect(lot, JSON.stringify(lot)).toMatchObject({ source: 'trade' });
    expect(wireUnits(lot.remaining), JSON.stringify(lot)).toBe(wireUnits(lot.qty));
    expect(lot.daysHeld, JSON.stringify(lot)).not.toBeNull();
    expect(lot.costUsd, JSON.stringify(lot)).not.toBeNull();
  }
  const pairs = (list) => list.map(({ qty, cost }) => `${qty}:${cost}`).sort();
  expect(pairs(booked.map((lot) => ({ qty: wireUnits(lot.qty), cost: wireUnits(lot.costUsd) })))).toEqual(pairs(lots));
  expect(booked.reduce((s, lot) => s + wireUnits(lot.costUsd), 0n)).toBe(paid);
  expect(booked.reduce((s, lot) => s + wireUnits(lot.remaining), 0n)).toBe(wireUnits(btc.total));
  await signIn(page, who);
  await page.goto('/money/pnl?asset=BTC');
  const main = page.locator('main').first();
  const rows = main.locator('tr[data-lot]');
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  // The room shows each of those lots, and only those: what is left, its cost to the shown cent, and days held.
  await expect(rows).toHaveCount(booked.length);
  for (const lot of booked) {
    const row = main.locator(`tr[data-lot="${lot.id}"]`);
    await expect(row).toHaveCount(1);
    await expect.poll(async () => shownUnits(await row.locator('td[data-col=left]').innerText())).toBe(wireUnits(lot.remaining));
    await expect(row.locator('td[data-col=cost]')).toHaveText(new RegExp(`^${DOLLARS}$`));
    await expect.poll(async () => shownUnits(await row.locator('td[data-col=cost]').innerText())).toBe(asShownUsd(lot.costUsd));
    await expect(row.locator('td[data-col=days]')).toHaveText(/^\d+$/);
  }
  const count = await rows.count();
  let shownLeft = 0n;
  let shownCost = 0n;
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    shownLeft += shownUnits(await row.locator('td[data-col=left]').innerText());
    await expect(row.locator('td[data-col=cost]')).toHaveText(new RegExp(`^${DOLLARS}$`));
    shownCost += shownUnits(await row.locator('td[data-col=cost]').innerText());
    await expect(row.locator('td[data-col=days]')).toHaveText(/^\d+$/);
  }
  expect(shownLeft, "the open lots hold the venue's BTC").toBe(wireUnits(btc.total));
  // A shown cost is within half a cent of its own; summed over the rows, within half a cent a row.
  const drift = shownCost > paid ? shownCost - paid : paid - shownCost;
  expect(drift <= BigInt(count) * toUnits('0.005'), `shown ${fromUnits(shownCost)} for paid ${fromUnits(paid)}`).toBe(true);

  // Sells the coins on the venue desk: a limit sell one percent under the venue's best bid, of every whole lot step of
  // the BTC the venue holds free, signed in the wallet.
  const since = new Date(Date.now() - 1_000);
  const { wallet } = await venueDesk(page);
  const { body: markets } = await testVenue('/markets', {});
  const market = markets.value.find((m) => m.symbol === VENUE_SPOT);
  expect(market, JSON.stringify(markets).slice(0, 300)).toBeTruthy();
  const step = toUnits(market.lotSize);
  const tick = toUnits(market.tickSize);
  const free = wireUnits((await venueBalance(who, owner, 'BTC')).free);
  const amount = (free / step) * step;
  expect(amount > 0n, `${fromUnits(free)} BTC free holds a whole lot step`).toBe(true);
  const { bid } = await venueBook(VENUE_SPOT);
  const price = fromUnits(((bid * 99n) / 100n / tick) * tick);
  await venueReviewLimit(page, 'sell', price, fromUnits(amount));
  const asked = wallet.requests.length;
  // A sell carries our builder fee: the review asks the wallet to approve it first, and Confirm sell waits for that.
  const sheet = reviewSheet(page);
  const builderLine = sheet.locator('[data-line="builder-fee"]');
  await expect(builderLine).toContainText('Not signed');
  await expect(sheet.getByRole('button', { name: 'Confirm sell' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet' }).click();
  await continueInWallet(page);
  // The wallet is asked once, for the approval, and the review then reads it as signed.
  await expect.poll(() => wallet.requests.length, { timeout: 20_000 }).toBe(asked + 1);
  await expect(builderLine).not.toContainText('Not signed', { timeout: 20_000 });
  await expect(sheet.getByRole('button', { name: 'Confirm sell' })).toBeEnabled({ timeout: 20_000 });
  expect(wallet.requests.length, 'the approval asked the wallet once').toBe(asked + 1);
  const approved = wallet.requests.length;
  await confirm(page, 'sell');
  await continueInWallet(page);
  await expect.poll(() => wallet.requests.length, { timeout: 20_000 }).toBe(approved + 1);
  expect(wallet.requests.at(-1).method).toBe('eth_signTypedData_v4');
  const sold = async () =>
    (await venueFills(who, owner, since))
      .filter((f) => f.symbol === VENUE_SPOT && f.side === 'sell')
      .reduce((s, f) => s + wireUnits(f.amount), 0n);
  await expect.poll(sold, { timeout: 20_000 }).toBe(amount);
  const sells = (await venueFills(who, owner, since)).filter((f) => f.symbol === VENUE_SPOT && f.side === 'sell');
  // What is left on the venue is below the market's lot step.
  expect(wireUnits((await venueBalance(who, owner, 'BTC')).total) < step).toBe(true);

  // After the sale: the realised result shows, as the venue's own fills make it, labelled as an indicator.
  const realisedUsd = realisedFifo(lots, sells);
  await page.goto('/money/pnl');
  await expect(main.getByTestId('money-label').filter({ hasText: 'Realised' }).first()).toBeVisible();
  const realised = main.locator('[data-testid=money-total][data-figure=realised]');
  // A signed dollar result: the sale and its fees leave a non-zero result, which can be under $1.
  await expect(realised).toHaveText(new RegExp(`^[+−]${DOLLARS}$`), { timeout: 30_000 });
  await expect.poll(async () => shownUnits(await realised.innerText()), { timeout: 30_000 }).toBe(asShownUsd(realisedUsd));
  await expect(main.locator('[data-testid=money-note][data-indicator=true]')).toHaveText(
    'Indicator, not tax advice. It is worked out from your own trades and is not a tax form.',
  );
});

/** #12's TEST wallet on TEST Base, where the stack connects no custody signer (no payout rail), saved in the address book. */
const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** The next authenticator code after the last one this run used, so no code is used twice. */
async function freshCode() {
  const state = run.read();
  const { totp } = await totpLib();
  const { code, step } = await nextCode(totp, state.secret, state.step);
  run.write({ step });
  return code;
}

/** Answers the "Confirm it's you" dialog with the next authenticator code. */
async function confirmItsMe(page) {
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Authenticator code or recovery code').fill(await freshCode());
  await dialog.getByRole('button', { name: 'Confirm' }).click();
}

test(`${J} #12 withdraws TEST 10 USDC from the venue to the wallet: the wallet signs, pending then done with its fees or "not known"; a session not stepped up is refused before the wallet is asked`, async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const person = account();
  const { owner } = run.read();
  // A session that has not stepped up asks the desk to withdraw, as a person can before they have any second factor:
  // the desk's confirmation has nothing to confirm with, so it offers to add a passkey there and no way to go on without
  // one. Nothing is sent to the door, the wallet is not asked and nothing is withdrawn. The door's own refusal of a
  // request with no confirmation is proven below.
  const unsteppedContext = await browser.newContext();
  try {
    const desk = await unsteppedContext.newPage();
    const { wallet: deskWallet, panel: deskPanel } = await venueDesk(desk);
    const free = wireUnits((await venueBalance(person, owner, 'USDC')).free);
    const deskAsked = deskWallet.requests.length;
    await deskPanel.getByRole('button', { name: /^Withdraw/ }).click();
    const deskForm = desk.getByRole('dialog', { name: /withdraw/i });
    await deskForm.getByRole('textbox', { name: /^Amount/ }).fill('10');
    const prepares = [];
    desk.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/venue/prepare') prepares.push(r.url());
    });
    await deskForm
      .getByRole('button', { name: /withdraw|sign|confirm/i })
      .last()
      .click();
    const confirmIt = desk.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(confirmIt).toContainText('A withdrawal needs a second factor and you have none.');
    const confirmKeys = confirmIt.getByTestId('step-up-confirm').getByRole('button');
    await expect(confirmKeys, 'adding a second factor is the only way on').toHaveText(['Add passkey', 'Use an authenticator app']);
    for (const key of await confirmKeys.all()) await expect(key).toBeEnabled();
    expect(prepares, 'the desk sends no withdrawal without a confirmation').toEqual([]);
    expect(deskWallet.requests.length, 'the wallet is not asked without a confirmation').toBe(deskAsked);
    expect(wireUnits((await venueBalance(person, owner, 'USDC')).free)).toBe(free);
  } finally {
    await unsteppedContext.close();
  }
  // A second factor to step up with, from Security. From here the account signs in only with a code, so the step's
  // reads use one session signed in with a fresh code, and the browser stays signed in.
  await signIn(page, person);
  const { totp } = await totpLib();
  const { secret, step } = await addAuthenticator(page, totp);
  run.write({ secret, step });
  const who = { ...person, client: await api(person, { totpCode: await freshCode() }) };
  const before = await venueBalance(who, owner, 'USDC');
  expect(wireUnits(before.free) >= toUnits('10')).toBe(true);
  // A session that has not stepped up is refused before the wallet is asked: nothing to sign, nothing withdrawn.
  const { wallet, panel } = await venueDesk(page, { signedIn: true });
  const asked = wallet.requests.length;
  await panel.getByRole('button', { name: /^Withdraw/ }).click();
  const form = page.getByRole('dialog', { name: /withdraw/i });
  await form.getByRole('textbox', { name: /^Amount/ }).fill('10');
  await expect(form).toContainText(`${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`);
  await form
    .getByRole('button', { name: /withdraw|sign|confirm/i })
    .last()
    .click();
  const stepUp = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await expect(stepUp).toBeVisible();
  await page.keyboard.press('Escape');
  expect(wallet.requests.length, 'the wallet is not asked before the step-up').toBe(asked);
  const unstepped = await who.client.post('/api/v1/venue/prepare', {
    owner,
    signer: { role: 'owner', address: owner },
    intent: { kind: 'withdraw', asset: 'USDC', amount: '10', destination: owner, withdrawalKey: `withdraw:${owner}:${J}-12-unstepped` },
  });
  expect(unstepped.status, JSON.stringify(unstepped.body).slice(0, 300)).toBe(403);
  expect(unstepped.body.intafacedCode, JSON.stringify(unstepped.body).slice(0, 300)).toBe('identity.step_up_required');
  expect(wireUnits((await venueBalance(who, owner, 'USDC')).free)).toBe(wireUnits(before.free));
  // Steps up, and the wallet signs the withdrawal.
  await form
    .getByRole('button', { name: /withdraw|sign|confirm/i })
    .last()
    .click();
  await confirmItsMe(page);
  await continueInWallet(page);
  await expect.poll(() => wallet.requests.length, { timeout: 20_000 }).toBe(asked + 1);
  expect(wallet.requests.at(-1).method).toBe('eth_signTypedData_v4');
  // The venue's withdrawal shows pending, then done, with its fee or "not known".
  const shown = page.getByTestId('venue-withdrawal').first();
  await expect(shown).toContainText(/pending/i, { timeout: 20_000 });
  const fee = shown
    .locator('div', { has: page.locator('dt', { hasText: /fee/i }) })
    .locator('dd')
    .first();
  await expect(fee).toHaveText(/not known|\d/);
  const settled = await testVenue('/test/settle-withdrawals', {});
  expect(settled.status).toBe(200);
  await expect(shown).toContainText(/done/i, { timeout: 30_000 });
  const nonce = await shown.getAttribute('data-nonce');
  expect(nonce, 'the withdrawal names the venue nonce it was signed with').toBeTruthy();
  const record = (await venueRead(who, `withdrawals/${encodeURIComponent(nonce)}`, owner)).value;
  expect(record).toMatchObject({ asset: 'USDC', status: 'done', destination: owner });
  expect(wireUnits(record.amount)).toBe(toUnits('10'));
  if (record.fee.known) await expect.poll(async () => shownUnits(await fee.innerText())).toBe(wireUnits(record.fee.value));
  else await expect(fee).toHaveText(/not known/i);
  const after = await venueBalance(who, owner, 'USDC');
  expect(wireUnits(before.total) - wireUnits(after.total)).toBe(toUnits('10') + (record.fee.known ? wireUnits(record.fee.value) : 0n));
  await panelEqualsVenue(page, who, owner);
});
