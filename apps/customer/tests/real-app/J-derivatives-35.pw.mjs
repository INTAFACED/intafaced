// World: book, gates, restart
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, journeyState, ROOT, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { ageRecord } from './test-age.mjs';
import {
  continueInWallet,
  openVenueDesk,
  openVenuePage,
  sameDecimal,
  testDeposit,
  testVenue,
  venueAccount,
  venueForThisFile,
  venueRecord,
  walletDoorAct,
} from './venue.mjs';
import { doorCalls, ledgerUntouched, ledgerView } from './venue-door.mjs';
import { connectWhenAsked } from './dex.mjs';
import { clearOfDayTurn, dayTurnWait, HOUR, MINUTE } from './clock.mjs';
import { confirmArm, confirmDrop, confirmMove } from './venue-exits.mjs';

// J-derivatives-35, "I set a daily loss limit that warns me or stops new trades, can't be loosened for 24 hours, and never
// stops an exit", in the running app against the stack's TEST venue simulator. One test per step, titled
// "J-derivatives-35 #<n>", run in order on one TEST person. The limit is the person's own setting, kept by svc-trade
// (src/venue/daily-loss-limit.ts): today's loss is the venue's own result, closed and open, and every opening order
// is judged against it at the door's prepare, before anything is signed. A close, a stop and a cancel are reduce-only or
// open nothing, so the limit never holds them. Nothing here moves through INTAFACED: the ledger posts nothing.
//
// Every figure is TEST and read from its source: today's loss and the times from svc-trade's own record of the limit
// (`trade.dailyLoss.get`), the orders, fills and positions from the TEST venue itself, never the page. The TEST perpetual
// ETH-PERP's TEST mark and ladder start at 3000; #2 moves both to 2600 so the half it closes realises a TEST loss of more
// than 100 USDC, and the file puts them back after. #5's 24 hours pass on the TEST age door (`daily-loss-limit`), which
// moves only this account's waiting change back in time; no clock moves. #10 holds the account in standard mode by the
// simulator's TEST control (`/test/account-mode`), so spot and perps are two balances to move between, and adds a TEST
// authenticator app, since a venue withdrawal is a stepped-up action.
const J = 'J-derivatives-35';
const SYMBOL = 'ETH-PERP';
const DESK = `/trade/futures?symbol=${SYMBOL}`;
const RULES = '/trade/risk/rules';
const START_USDC = '1000';
const MARK = '3000';
const LOW = '2600';
const LEVERAGE = '3';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const DAY_MS = 86_400_000;

test.describe.configure({ mode: 'default' });
venueForThisFile(test, 'on', { strict: false });
test.afterAll(async () => {
  await testVenue('/test/set-mark', { symbol: SYMBOL, price: MARK }).catch(() => undefined);
  await testVenue('/test/ladder-mid', { symbol: SYMBOL, price: MARK }).catch(() => undefined);
});

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey || !s.owner) throw new Error(`${J} #1 made no account and wallet, so this step has no one to act as`);
  return s;
}

/** svc-trade's own record of the limit: the terms in force, a change waiting, and today's loss with its times. */
async function limitView(session = null) {
  const s = state();
  const me = session ?? (await api(s.account));
  const res = await me.get(`/api/trade/trpc/dailyLoss.get?input=${encodeURIComponent(JSON.stringify({ owner: s.owner }))}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/** A figure as the app writes it (displayAmount): thousands grouped, every decimal kept. */
const shown = (v) => {
  const [whole, fraction] = v.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
};
const nextUtcMidnight = (sinceIso) => new Date(Date.parse(sinceIso) + DAY_MS).toISOString();
const positionOf = async (owner) => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL) ?? null;
const openOrders = async (owner) => (await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === SYMBOL);
/**
 * Today's loss from the TEST venue's own record since svc-trade's start of day: realised results less every fee (each in USDC on this
 * perp), funding, and what the open position lost. This account opened everything today.
 */
async function venueLoss(owner, since) {
  let result = 0n;
  for (const f of (await venueRecord(owner, '/fills', { since: new Date(Date.parse(since)).toISOString() })).value) {
    expect(f.feeAsset).toBe('USDC');
    if (f.realisedPnl !== null) result += toUnits(f.realisedPnl);
    result -= toUnits(f.venueFee) + toUnits(f.builderFee);
  }
  for (const paid of (await venueRecord(owner, '/funding-payments', { since: new Date(Date.parse(since)).toISOString() })).value)
    result += toUnits(paid.amount);
  for (const p of (await venueRecord(owner, '/positions')).value) result += toUnits(p.unrealisedPnl);
  return result < 0n ? -result : 0n;
}
const signatures = (wallet) => wallet.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;

/** Every POST to the venue door's submit from this page from now on: one per action the venue was sent. */
function submits(page) {
  const seen = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/v1/venue/submit')) seen.push(req.postDataJSON());
  });
  return seen;
}

async function setMarket(price) {
  for (const route of ['/test/set-mark', '/test/ladder-mid']) {
    const moved = await testVenue(route, { symbol: SYMBOL, price });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  }
}

const rules = (page) => page.getByTestId('daily-loss');
const cooldown = (page) => page.getByTestId('loss-cooldown');
const form = (page) => page.getByTestId('daily-loss-form');
const ticket = (page) => page.getByTestId('venue-ticket');
const row = (page) => page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);

/** The TEST wallet each page already has: a page installs it once, then only goes to the next room and reconnects. */
const wallets = new WeakMap();

/** Goes to `path` on a page whose wallet is installed, connecting it when the room asks. */
async function goWithWallet(page, path) {
  const wallet = wallets.get(page);
  await page.goto(path);
  const address = page.getByTestId('venue-wallet-address');
  await connectWhenAsked(page, address);
  await expect(address).toHaveText(wallet.address.toLowerCase());
  return wallet;
}

async function openRules(page) {
  if (wallets.has(page)) return goWithWallet(page, RULES);
  const s = state();
  const wallet = await openVenuePage(page, s.account, RULES, s.walletKey);
  wallets.set(page, wallet);
  return wallet;
}
async function openDesk(page) {
  let wallet;
  if (wallets.has(page)) wallet = await goWithWallet(page, DESK);
  else {
    const s = state();
    wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
    wallets.set(page, wallet);
  }
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(SYMBOL, { timeout: 20_000 });
  return wallet;
}

/** Chooses the mode and limit on the Risk rules form and saves; answers the saved line. */
async function saveRule(page, { mode, limit }) {
  const f = form(page);
  await f.getByRole('group', { name: 'When the limit is reached', exact: true }).getByRole('button', { name: mode, exact: true }).click();
  await f.getByRole('textbox', { name: 'Limit (USDC)', exact: true }).fill(limit);
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = page.getByTestId('daily-loss-saved');
  await expect(saved).toBeVisible({ timeout: 15_000 });
  return saved;
}

/** svc-trade's own record of the cool-down after a loss: its terms, a change waiting, and the close it runs from. */
async function coolView() {
  const s = state();
  const me = await api(s.account);
  const res = await me.get(`/api/trade/trpc/coolDown.get?input=${encodeURIComponent(JSON.stringify({ owner: s.owner }))}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/** Chooses the cool-down's mode and minutes on Risk rules and saves; answers the saved line. */
async function saveCooldown(page, { mode, minutes }) {
  const f = page.getByTestId('loss-cooldown-form');
  await f.getByRole('group', { name: 'After a losing close', exact: true }).getByRole('button', { name: mode, exact: true }).click();
  await f.getByRole('textbox', { name: 'Minutes', exact: true }).fill(minutes);
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = page.getByTestId('loss-cooldown-saved');
  await expect(saved).toBeVisible({ timeout: 15_000 });
  return saved;
}

/** The newest close on the TEST venue's own fills of the last day whose realised result, less its fees, is below zero. */
async function venueLastLosingClose(owner) {
  let last = null;
  for (const f of (await venueRecord(owner, '/fills', { since: new Date(Date.now() - DAY_MS).toISOString() })).value) {
    if (f.realisedPnl === null || toUnits(f.realisedPnl) === 0n) continue;
    expect(f.feeAsset).toBe('USDC');
    if (toUnits(f.realisedPnl) - toUnits(f.venueFee) - toUnits(f.builderFee) >= 0n) continue;
    if (!last || Date.parse(f.filledAt) > Date.parse(last.filledAt)) last = f;
  }
  return last;
}

/** The ticket filled for a long of `size` ETH (market up to 100 above the best ask, or a limit at `price`) and Review pressed; returns the sheet. */
async function reviewLong(page, size, price = null) {
  const t = ticket(page);
  const [ask] = (await testVenue('/book', { symbol: SYMBOL, depth: 1 })).body.value.asks;
  await t.getByRole('button', { name: 'Long', exact: true }).click();
  await t.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await t.getByRole('option', { name: price ? 'Limit' : 'Market', exact: true }).click();
  await t.getByRole('textbox', { name: 'Size (ETH)', exact: true }).fill(size);
  await t
    .getByRole('textbox', { name: price ? 'Price' : 'Worst price (slippage limit)', exact: true })
    .fill(price ?? String(Number(ask.price) + 100));
  await t.getByRole('button', { name: 'Review long', exact: true }).click();
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  const approval = sheet.locator('[data-line="builder-approval"]');
  if ((await approval.count()) > 0 && !/Signed, up to/.test(await approval.innerText())) {
    await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
    await continueInWallet(page);
    await expect(approval).toHaveText(/Signed, up to/, { timeout: 15_000 });
  }
  return sheet;
}

/** The position's exit-orders dialog, from its row. */
async function exitOrders(page) {
  await row(page)
    .getByRole('button', { name: `Exit orders ${SYMBOL}`, exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: `Exit orders for ${SYMBOL}`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test(`${J} #1 opens Risk rules: the daily loss limit off; turning it on offers "Warn me" (the default) or "Stop new trades", the limit and the time the day resets`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  // The journey's start: a verified TEST person, a TEST wallet with TEST 1000 USDC in its venue account, no limit set.
  const account = await signUp(page, 'jd35');
  await verify(page, account);
  const walletKey = testWalletKey();
  run.reset({ account, walletKey, owner: '' });
  const wallet = await openVenueDesk(page, account, DESK, walletKey);
  const owner = wallet.address.toLowerCase();
  run.write({ owner, ledger: await ledgerView(account) });
  expect(await testDeposit(owner, 'USDC', START_USDC, `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  const before = await limitView();
  expect(before).toMatchObject({ owner, asset: 'USDC', active: null, pending: null });

  await page.goto(RULES);
  await expect(page.getByRole('heading', { name: 'Risk rules', exact: true, level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('venue-wallet-address')).toHaveText(owner, { timeout: 20_000 });
  const section = rules(page);
  await expect(section.getByTestId('daily-loss-state')).toHaveText('Off');
  await expect(section.getByTestId('daily-loss-state')).toHaveAttribute('data-mode', 'off');
  await expect(form(page)).toHaveCount(0);
  await section.getByRole('button', { name: 'Turn on', exact: true }).click();

  const modes = form(page).getByRole('group', { name: 'When the limit is reached', exact: true });
  await expect(modes.getByRole('button')).toHaveText(['Warn me', 'Stop new trades']);
  await expect(modes.getByRole('button', { name: 'Warn me', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(modes.getByRole('button', { name: 'Stop new trades', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(form(page).getByRole('textbox', { name: 'Limit (USDC)', exact: true })).toHaveValue('');
  // The day resets at the next 00:00 UTC, as svc-trade counts it.
  const view = await limitView();
  const reset = section.getByTestId('daily-loss-reset');
  await expect(reset).toHaveAttribute('data-resets-at', view.today.resetsAt);
  expect(view.today.resetsAt).toBe(nextUtcMidnight(view.today.since));
  await expect(reset).toContainText('The day resets at 00:00 UTC: next at');
  await stepPicture();
  // Opening the form saved nothing: the limit is still off.
  expect((await limitView()).active).toBeNull();
});

test(`${J} #2 sets a TEST limit of 100 USDC with "Warn me" and closes TEST trades that lose more than that: today's loss from the venue, open position included, with its as-of time, against the limit; once reached, a warning on the desk naming both figures; an opening order still goes after a confirm that names the limit`, async ({
  page,
  stepPicture,
}) => {
  // #2's losing trades and every read of today's loss through #6 (about 2 minutes on CI) must fall in one UTC day, as
  // svc-trade counts it: start only when the day has this long left, or today's loss resets to zero under #3 to #6.
  const sameDay = 15 * MINUTE;
  test.setTimeout(480_000 + dayTurnWait(Date.now(), sameDay));
  await clearOfDayTurn(page, sameDay);
  const { owner } = state();
  await openRules(page);
  await rules(page).getByRole('button', { name: 'Turn on', exact: true }).click();
  await expect(await saveRule(page, { mode: 'Warn me', limit: '100' })).toHaveText('Saved. It applies now.');
  await expect(rules(page).getByTestId('daily-loss-state')).toHaveText('On: warn me once today’s loss reaches 100 USDC');
  expect((await limitView()).active).toEqual({ mode: 'advisory', limit: '100' });

  // TEST trades: a long of 0.6 ETH at 3x from the desk, then the TEST market falls to 2600 and half is closed.
  const wallet = await openDesk(page);
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill(LEVERAGE);
  await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });
  const entry = await reviewLong(page, '0.6');
  // Below the limit, no confirm is asked.
  await expect(entry.getByTestId('daily-loss-confirm')).toHaveCount(0);
  await entry.getByRole('button', { name: 'Open long', exact: true }).click();
  await continueInWallet(page);
  await expect(entry.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 15_000 });
  await entry.getByRole('button', { name: 'Back', exact: true }).click();
  expect(sameDecimal((await positionOf(owner)).size, '0.6')).toBe(true);
  await setMarket(LOW);
  await expect(page.getByTestId('daily-loss-desk')).toHaveAttribute('data-state', 'advisory', { timeout: 20_000 });
  console.log(`PROOF before the close the desk says ${await page.getByTestId('daily-loss-desk').getAttribute('data-loss')}`);
  await page.route(/dailyLoss\.get/, async (route) => {
    const answer = await route.fetch().catch(() => null);
    await new Promise((done) => setTimeout(done, 2_500));
    if (answer) await route.fulfill({ response: answer }).catch(() => undefined);
    else await route.abort().catch(() => undefined);
  });
  const close = row(page).getByTestId('venue-close');
  await close.getByRole('textbox').fill('50');
  await close.getByRole('button', { name: 'Close 50%', exact: true }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await continueInWallet(page);
  await expect(close.getByTestId('venue-close-outcome')).toContainText('Close of 0.3 ETH: Filled on the venue.', { timeout: 15_000 });

  // Today's loss is the venue's own closed and open result, less every fee and funding: more than the TEST 100 USDC limit, and the figure
  // svc-trade counts is the venue's to the last unit.
  const view = await limitView();
  const onVenue = await venueLoss(owner, view.today.since);
  expect(onVenue > toUnits('100')).toBe(true);
  expect(toUnits(view.today.loss)).toBe(onVenue);
  expect(view.today.reached).toBe(true);

  // The desk warns, naming both figures. An open loss counts too, so the warning can stand there from before the close: it comes to the
  // figure after it by itself.
  const warning = page.getByTestId('daily-loss-desk');
  await expect(warning).toHaveAttribute('data-state', 'advisory', { timeout: 20_000 });
  const waitedFrom = Date.now();
  await expect(warning).toHaveAttribute('data-loss', view.today.loss, { timeout: 20_000 });
  console.log(`PROOF the desk came to ${view.today.loss} after ${Date.now() - waitedFrom} ms`);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const lossNow = await warning.getAttribute('data-loss');
  expect(lossNow).toBe((await limitView()).today.loss);
  expect(toUnits(lossNow)).toBe(await venueLoss(owner, view.today.since));
  await expect(warning).toContainText(`you have lost ${shown(lossNow)} USDC today, reaching your limit of 100 USDC`);

  // An opening order (a TEST limit long of 0.1 ETH at 2000, resting under the book) asks a confirm naming the limit; it
  // goes once ticked.
  const signedBefore = signatures(wallet);
  const sheet = await reviewLong(page, '0.1', '2000');
  const confirm = sheet.getByTestId('daily-loss-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveAttribute('data-limit', '100');
  await expect(confirm).toContainText('has reached your daily loss limit of 100 USDC');
  const open = sheet.getByRole('button', { name: 'Add to long', exact: true });
  await expect(open).toBeDisabled();
  await confirm.getByRole('checkbox', { name: 'Open it anyway, past my daily loss limit of 100 USDC', exact: true }).check();
  await expect(open).toBeEnabled();
  await open.click();
  await continueInWallet(page);
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 15_000 });
  expect(signatures(wallet) - signedBefore).toBe(1);
  const resting = (await openOrders(owner)).filter((o) => !o.reduceOnly && o.side === 'buy');
  expect(resting).toHaveLength(1);
  expect(sameDecimal(resting[0].price, '2000')).toBe(true);
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();

  // Risk rules shows today's loss from the venue, with its as-of time, against the limit.
  await openRules(page);
  const today = rules(page).getByTestId('daily-loss-today');
  const shownLoss = await today.getAttribute('data-loss', { timeout: 20_000 });
  const read = await limitView();
  expect(shownLoss).toBe(read.today.loss);
  expect(toUnits(shownLoss)).toBe(await venueLoss(owner, read.today.since));
  await expect(today).toContainText(`Today’s loss from`);
  await expect(today).toContainText(`${shown(shownLoss)} USDC of your 100 USDC limit.`);
  await expect(today).toContainText('As of');
  await expect(today).toHaveAttribute('data-as-of', /^\d{4}-\d{2}-\d{2}T/);
  await expect(rules(page).getByTestId('daily-loss-reached')).toContainText('has reached your limit of 100 USDC');
  await stepPicture();
});

test(`${J} #3 switches to "Stop new trades": takes effect at once; an opening order is refused naming the limit, today's loss and when the day resets; nothing is sent`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner } = state();
  await openRules(page);
  await expect(await saveRule(page, { mode: 'Stop new trades', limit: '100' })).toHaveText('Saved. It applies now.');
  await expect(rules(page).getByTestId('daily-loss-state')).toHaveText('On: stop new trades once today’s loss reaches 100 USDC');
  await expect(rules(page).getByTestId('daily-loss-pending')).toHaveCount(0);
  expect(await limitView()).toMatchObject({ active: { mode: 'blocking', limit: '100' }, pending: null });

  const wallet = await openDesk(page);
  const view = await limitView();
  const banner = page.getByTestId('daily-loss-desk');
  await expect(banner).toHaveAttribute('data-state', 'blocking', { timeout: 20_000 });
  await expect(banner).toHaveAttribute('data-resets-at', view.today.resetsAt);
  await expect(banner).toContainText('New opening orders are stopped until the day resets at');

  const ordersBefore = await openOrders(owner);
  const positionBefore = await positionOf(owner);
  const signedBefore = signatures(wallet);
  const sent = submits(page);
  const sheet = await reviewLong(page, '0.1', '2000');
  await sheet.getByRole('button', { name: 'Add to long', exact: true }).click();
  const refused = sheet.getByTestId('daily-loss-refused');
  await expect(refused).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByTestId('venue-outcome').last()).toHaveAttribute('data-code', 'trade.daily_loss_limit_reached');
  const now = await limitView();
  await expect(refused).toHaveAttribute('data-resets-at', now.today.resetsAt);
  expect(now.today.resetsAt).toBe(nextUtcMidnight(now.today.since));
  await expect(refused).toContainText(
    `Today’s loss of ${shown(now.today.loss)} USDC has reached your daily loss limit of 100 USDC, so this opening order was refused. Nothing was sent. The day resets at`,
  );
  // svc-trade's own refusal names the same: the limit, today's loss and the reset.
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText(
    `reaching your daily loss limit of 100 USDC, so no new opening order is placed until the day resets at ${now.today.resetsAt}`,
  );
  await stepPicture();
  // Nothing was sent: the refusal is the answer to the prepare, before any wallet prompt or submit.
  expect(signatures(wallet)).toBe(signedBefore);
  expect(sent).toHaveLength(0);
  expect(await openOrders(owner)).toEqual(ordersBefore);
  expect((await positionOf(owner)).size).toBe(positionBefore.size);
});

test(`${J} #4 closes a position, moves its stop and cancels an order while stopped: each goes to the venue once, with no warning or wait`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(480_000);
  const { owner } = state();
  expect((await limitView()).active).toEqual({ mode: 'blocking', limit: '100' });
  const wallet = await openDesk(page);
  await expect(page.getByTestId('daily-loss-desk')).toHaveAttribute('data-state', 'blocking', { timeout: 20_000 });
  const sent = submits(page);

  // A stop loss on the position, then moved: the old trigger order cancelled and the new one placed, each sent once.
  const dialog = await exitOrders(page);
  await dialog.getByRole('button', { name: 'Stop loss', exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Size to close', exact: true }).fill('0.3');
  await dialog.getByRole('textbox', { name: 'Trigger price', exact: true }).fill('2300');
  await dialog.getByRole('button', { name: 'Arm exit order', exact: true }).click();
  await confirmArm(page);
  await continueInWallet(page);
  await expect(dialog.getByTestId('protection-outcome')).toHaveText('Armed on the venue.', { timeout: 15_000 });
  const stopAt = async (price) => (await openOrders(owner)).filter((o) => o.reduceOnly && o.trigger && sameDecimal(o.trigger.price, price));
  await expect.poll(async () => (await stopAt('2300')).length, { timeout: 15_000 }).toBe(1);
  const armed = dialog.locator('li[data-kind="stop_loss"][data-status="armed"]');
  await expect(armed).toHaveCount(1, { timeout: 15_000 });
  // A move to a trigger above the mark (a long's stop must rest below it) is refused before the old stop is cancelled:
  // nothing is signed or sent, and the stop at 2300 still rests on the venue.
  const beforeWrongMove = { signed: signatures(wallet), sent: sent.length };
  await armed.getByTestId('protection-move').getByRole('textbox', { name: 'New trigger price', exact: true }).fill('5000');
  await armed.getByTestId('protection-move').getByRole('button', { name: 'Move', exact: true }).click();
  const wrongMove = armed.getByTestId('protection-refusal');
  await expect(wrongMove).toContainText('it must be below it. Nothing was cancelled: your stop loss at 2300 still rests.', {
    timeout: 15_000,
  });
  await expect(wrongMove).toContainText('trade.protection_wrong_side');
  expect(signatures(wallet) - beforeWrongMove.signed).toBe(0);
  expect(sent.length - beforeWrongMove.sent).toBe(0);
  expect(await stopAt('2300')).toHaveLength(1);
  await expect(dialog.locator('li[data-kind="stop_loss"][data-status="armed"]')).toHaveCount(1);
  const beforeMove = { signed: signatures(wallet), sent: sent.length };
  await armed.getByTestId('protection-move').getByRole('textbox', { name: 'New trigger price', exact: true }).fill('2400');
  await armed.getByTestId('protection-move').getByRole('button', { name: 'Move', exact: true }).click();
  await confirmMove(page);
  await continueInWallet(page);
  await continueInWallet(page);
  await expect.poll(async () => (await stopAt('2400')).length, { timeout: 20_000 }).toBe(1);
  // The new stop rests before the old one is cancelled (a move never leaves the position without one): the old one goes next.
  await expect.poll(async () => (await stopAt('2300')).length, { timeout: 20_000 }).toBe(0);
  await expect(dialog.locator('li[data-kind="stop_loss"][data-status="armed"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(dialog.locator('li[data-kind="stop_loss"][data-status="armed"]')).toContainText('2400', { timeout: 15_000 });
  await expect(dialog.getByTestId('protection-refusal')).toHaveCount(0);
  expect(signatures(wallet) - beforeMove.signed).toBe(2);
  expect(sent.length - beforeMove.sent).toBe(2);

  // An order cancelled: a TEST take profit resting on the venue as a trigger order, then cancelled; one signed cancel,
  // and the venue no longer holds it.
  await dialog.getByRole('button', { name: 'Take profit', exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Size to close', exact: true }).fill('0.3');
  await dialog.getByRole('textbox', { name: 'Trigger price', exact: true }).fill('3000');
  await dialog.getByRole('button', { name: 'Arm exit order', exact: true }).click();
  await confirmArm(page);
  await continueInWallet(page);
  await expect(dialog.getByTestId('protection-outcome')).toHaveText('Armed on the venue.', { timeout: 15_000 });
  const targetAt = async () => (await openOrders(owner)).filter((o) => o.reduceOnly && o.trigger && sameDecimal(o.trigger.price, '3000'));
  await expect.poll(async () => (await targetAt()).length, { timeout: 15_000 }).toBe(1);
  const target = dialog.locator('li[data-kind="take_profit"][data-status="armed"]');
  await expect(target).toHaveCount(1, { timeout: 15_000 });
  const beforeCancel = { signed: signatures(wallet), sent: sent.length };
  await target.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDrop(page);
  await continueInWallet(page);
  await expect.poll(async () => (await targetAt()).length, { timeout: 20_000 }).toBe(0);
  expect(signatures(wallet) - beforeCancel.signed).toBe(1);
  expect(sent.length - beforeCancel.sent).toBe(1);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();

  // The whole position closed: one signed reduce-only close, filled; no confirm, warning or refusal on the way.
  const beforeClose = { signed: signatures(wallet), sent: sent.length };
  const close = row(page).getByTestId('venue-close');
  await close.getByRole('textbox').fill('100');
  await close.getByRole('button', { name: 'Close 100%', exact: true }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await continueInWallet(page);
  await expect(close).toHaveCount(0, { timeout: 20_000 });
  expect(await positionOf(owner)).toBeNull();
  expect(signatures(wallet) - beforeClose.signed).toBe(1);
  expect(sent.length - beforeClose.sent).toBe(1);
  await expect(page.getByTestId('daily-loss-confirm')).toHaveCount(0);
  await expect(page.getByTestId('daily-loss-refused')).toHaveCount(0);
  await stepPicture();
  // The limit held all along: it is still stop new trades at 100.
  expect((await limitView()).active).toEqual({ mode: 'blocking', limit: '100' });
  // Nothing moved through INTAFACED: the ledger posted nothing for the person since the journey started.
  await ledgerUntouched(state());
});

test(`${J} #5 raises the limit to TEST 300 USDC, then switches back to "Warn me": each change shown as waiting, with the time it takes effect, 24 hours later; until then the 100 USDC limit and "Stop new trades" still hold; after 24 hours (TEST clock) the new settings apply`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(480_000);
  const { owner } = state();
  await openRules(page);
  const section = rules(page);
  const pending = section.getByTestId('daily-loss-pending');

  // Raise to 300: it waits 24 hours from when it was asked.
  const askedRaise = Date.now();
  await expect(await saveRule(page, { mode: 'Stop new trades', limit: '300' })).toContainText(
    'Saved. It loosens your limit, so it waits 24 hours, until',
  );
  const raised = await limitView();
  expect(raised).toMatchObject({ active: { mode: 'blocking', limit: '100' }, pending: { terms: { mode: 'blocking', limit: '300' } } });
  const raiseAt = Date.parse(raised.pending.effectiveAt);
  expect(raiseAt - askedRaise).toBeGreaterThanOrEqual(DAY_MS - 1_000);
  expect(raiseAt - Date.now()).toBeLessThanOrEqual(DAY_MS);
  await expect(pending).toHaveAttribute('data-effective-at', raised.pending.effectiveAt);
  await expect(pending).toContainText('Asked: stop new trades at 300 USDC. Takes effect at');
  await expect(pending).toContainText('Until then stop new trades at 100 USDC still holds.');
  await expect(section.getByTestId('daily-loss-state')).toHaveText('On: stop new trades once today’s loss reaches 100 USDC');

  // Back to "Warn me" (at 300): looser again, so it waits too, 24 hours from this ask.
  const askedWarn = Date.now();
  await expect(await saveRule(page, { mode: 'Warn me', limit: '300' })).toContainText('waits 24 hours, until');
  // The page shows the new ask only once svc-trade has answered this save, so its record is read after that.
  await expect(pending).toContainText('Asked: warn me at 300 USDC. Takes effect at');
  const warned = await limitView();
  expect(warned).toMatchObject({ active: { mode: 'blocking', limit: '100' }, pending: { terms: { mode: 'advisory', limit: '300' } } });
  expect(Date.parse(warned.pending.effectiveAt) - askedWarn).toBeGreaterThanOrEqual(DAY_MS - 1_000);
  await expect(pending).toHaveAttribute('data-effective-at', warned.pending.effectiveAt);
  await expect(pending).toContainText('Until then stop new trades at 100 USDC still holds.');
  await stepPicture();

  // Until then the 100 USDC limit and "Stop new trades" still hold: an opening order is refused, nothing sent.
  const wallet = await openDesk(page);
  await expect(page.getByTestId('daily-loss-desk')).toHaveAttribute('data-state', 'blocking', { timeout: 20_000 });
  const signedBefore = signatures(wallet);
  const sheet = await reviewLong(page, '0.1', '2000');
  await sheet.getByRole('button', { name: 'Open long', exact: true }).click();
  await expect(sheet.getByTestId('daily-loss-refused')).toBeVisible({ timeout: 15_000 });
  expect(signatures(wallet)).toBe(signedBefore);
  expect(await positionOf(owner)).toBeNull();
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();

  // 24 hours pass on the TEST clock: the waiting change is moved back until its time is a second gone.
  const left = Date.parse((await limitView()).pending.effectiveAt) - Date.now();
  await ageRecord('trade', 'daily-loss-limit', owner, Math.min(DAY_MS, left + 1_000));
  const after = await limitView();
  expect(after).toMatchObject({ active: { mode: 'advisory', limit: '300' }, pending: null });
  await openRules(page);
  await expect(rules(page).getByTestId('daily-loss-state')).toHaveText('On: warn me once today’s loss reaches 300 USDC', {
    timeout: 20_000,
  });
  await expect(rules(page).getByTestId('daily-loss-pending')).toHaveCount(0);
  // Today's loss is under the new 300 USDC limit, so the desk neither warns nor asks a confirm of an opening order.
  expect(toUnits(after.today.loss) < toUnits('300')).toBe(true);
  expect(after.today.reached).toBe(false);
  await openDesk(page);
  await expect(page.getByTestId('venue-ticket')).toBeVisible();
  await expect(page.getByTestId('daily-loss-desk')).toHaveCount(0);
  const next = await reviewLong(page, '0.1', '2000');
  await expect(next.getByTestId('daily-loss-confirm')).toHaveCount(0);
  await expect(next.getByRole('button', { name: 'Open long', exact: true })).toBeEnabled();
});

test(`${J} #6 lowers the limit to TEST 50 USDC: takes effect at once`, async ({ page, stepPicture }) => {
  test.setTimeout(300_000);
  const { owner } = state();
  await openRules(page);
  await expect(await saveRule(page, { mode: 'Warn me', limit: '50' })).toHaveText('Saved. It applies now.');
  await expect(rules(page).getByTestId('daily-loss-state')).toHaveText('On: warn me once today’s loss reaches 50 USDC');
  await expect(rules(page).getByTestId('daily-loss-state')).toHaveAttribute('data-limit', '50');
  await expect(rules(page).getByTestId('daily-loss-pending')).toHaveCount(0);
  const view = await limitView();
  expect(view).toMatchObject({ active: { mode: 'advisory', limit: '50' }, pending: null });
  // At once: today's loss on the venue's own fills already passes 50, so the limit is reached now, against that figure.
  const onVenue = await venueLoss(owner, view.today.since);
  expect(onVenue > toUnits('50')).toBe(true);
  expect(toUnits(view.today.loss)).toBe(onVenue);
  expect(view.today.reached).toBe(true);
  const today = rules(page).getByTestId('daily-loss-today');
  await expect(today).toHaveAttribute('data-loss', view.today.loss, { timeout: 20_000 });
  await expect(today).toContainText(`${shown(view.today.loss)} USDC of your 50 USDC limit.`);
  await expect(rules(page).getByTestId('daily-loss-reached')).toContainText('has reached your limit of 50 USDC');
  await stepPicture();
});

test(`${J} #7 turns on "Cool down after a loss" with TEST 30 minutes and "Stop new trades", then closes a TEST trade at a loss: off until set; for 30 minutes after the losing close an opening order is refused, naming the rule, the losing close and when the cool-down ends; with "Warn me" the order goes after a confirm naming the rule; a reduce-only close, stop, target and cancel go as normal`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const { owner } = state();

  // The trade to close: a TEST long of 0.4 ETH from the desk (the 50 USDC daily loss limit warns, so its confirm is ticked).
  const wallet = await openDesk(page);
  const entry = await reviewLong(page, '0.4');
  await entry.getByTestId('daily-loss-confirm').getByRole('checkbox').check();
  await entry.getByRole('button', { name: 'Open long', exact: true }).click();
  await continueInWallet(page);
  await expect(entry.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 15_000 });
  await entry.getByRole('button', { name: 'Back', exact: true }).click();
  expect(sameDecimal((await positionOf(owner)).size, '0.4')).toBe(true);

  // Off until set, then turned on: 30 minutes, "Stop new trades".
  await openRules(page);
  const section = cooldown(page);
  const ruleState = section.getByTestId('loss-cooldown-state');
  await expect(ruleState).toHaveText('Off', { timeout: 20_000 });
  await expect(ruleState).toHaveAttribute('data-mode', 'off');
  expect(await coolView()).toMatchObject({ active: null, pending: null, cooling: null });
  await section.getByRole('button', { name: 'Turn on', exact: true }).click();
  await expect(await saveCooldown(page, { mode: 'Stop new trades', minutes: '30' })).toHaveText('Saved. It applies now.');
  await expect(ruleState).toHaveText('On: stop new trades for 30 minutes after a losing close');
  expect(await coolView()).toMatchObject({ active: { mode: 'blocking', minutes: 30 }, pending: null });

  // The TEST market falls from 2600 to 2500 and half the long is closed: a losing close.
  await openDesk(page);
  await setMarket('2500');
  const close = row(page).getByTestId('venue-close');
  await close.getByRole('textbox').fill('50');
  await close.getByRole('button', { name: 'Close 50%', exact: true }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await continueInWallet(page);
  await expect(close.getByTestId('venue-close-outcome')).toContainText('Close of 0.2 ETH: Filled on the venue.', { timeout: 15_000 });

  // svc-trade runs the cool-down from that close, as the venue's own fills show it, for 30 minutes.
  const lost = await venueLastLosingClose(owner);
  expect(lost).not.toBeNull();
  expect(lost.symbol).toBe(SYMBOL);
  const cooling = (await coolView()).cooling;
  expect(cooling.lossFillId).toBe(lost.fillId);
  expect(Date.parse(cooling.lossAt)).toBe(Date.parse(lost.filledAt));
  expect(cooling.endsAt).toBe(new Date(Date.parse(lost.filledAt) + 30 * MINUTE).toISOString());

  // An opening order is refused, naming the rule, the losing close and when the cool-down ends; nothing is sent.
  const ordersBefore = await openOrders(owner);
  const positionBefore = await positionOf(owner);
  const signedBefore = signatures(wallet);
  const sent = submits(page);
  const sheet = await reviewLong(page, '0.1', '2000');
  await sheet.getByTestId('daily-loss-confirm').getByRole('checkbox').check();
  await sheet.getByRole('button', { name: 'Add to long', exact: true }).click();
  const refused = sheet.getByTestId('loss-cooldown-refused');
  await expect(refused).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByTestId('venue-outcome').last()).toHaveAttribute('data-code', 'trade.cool_down_active');
  await expect(refused).toHaveAttribute('data-ends-at', cooling.endsAt);
  await expect(refused).toHaveAttribute('data-loss-at', cooling.lossAt);
  await expect(refused).toContainText('A close at');
  await expect(refused).toContainText(
    'lost money, so this opening order was refused under your cool-down of 30 minutes. Nothing was sent. The cool-down ends at',
  );
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText(
    `your cool-down after a loss holds new opening orders for 30 minutes: ${SYMBOL} closed at a loss at ${cooling.lossAt}, so it ends at ${cooling.endsAt}`,
  );
  // The picture waits for the close's notices to go, so none covers the refusal.
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 });
  await refused.scrollIntoViewIfNeeded();
  await stepPicture();
  expect(signatures(wallet)).toBe(signedBefore);
  expect(sent).toHaveLength(0);
  expect(await openOrders(owner)).toEqual(ordersBefore);
  expect((await positionOf(owner)).size).toBe(positionBefore.size);
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();

  // While it cools, a stop and a target are armed, the target cancelled and the rest of the position closed: each goes to
  // the venue once, with no cool-down confirm or refusal.
  const dialog = await exitOrders(page);
  const once = async (act) => {
    const before = { signed: signatures(wallet), sent: sent.length };
    await act();
    expect(signatures(wallet) - before.signed).toBe(1);
    expect(sent.length - before.sent).toBe(1);
  };
  const arm = (kind, trigger) =>
    once(async () => {
      await dialog.getByRole('button', { name: kind, exact: true }).click();
      await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
      await dialog.getByRole('textbox', { name: 'Size to close', exact: true }).fill('0.2');
      await dialog.getByRole('textbox', { name: 'Trigger price', exact: true }).fill(trigger);
      await dialog.getByRole('button', { name: 'Arm exit order', exact: true }).click();
      await confirmArm(page);
      await continueInWallet(page);
      await expect(dialog.getByTestId('protection-outcome')).toHaveText('Armed on the venue.', { timeout: 15_000 });
    });
  const triggerAt = async (price) =>
    (await openOrders(owner)).filter((o) => o.reduceOnly && o.trigger && sameDecimal(o.trigger.price, price));
  await arm('Stop loss', '2300');
  await expect.poll(async () => (await triggerAt('2300')).length, { timeout: 15_000 }).toBe(1);
  await arm('Take profit', '2700');
  await expect.poll(async () => (await triggerAt('2700')).length, { timeout: 15_000 }).toBe(1);
  const target = dialog.locator('li[data-kind="take_profit"][data-status="armed"]');
  await expect(target).toHaveCount(1, { timeout: 15_000 });
  await once(async () => {
    await target.getByRole('button', { name: 'Cancel', exact: true }).click();
    await confirmDrop(page);
    await continueInWallet(page);
    await expect.poll(async () => (await triggerAt('2700')).length, { timeout: 20_000 }).toBe(0);
  });
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await once(async () => {
    await close.getByRole('textbox').fill('100');
    await close.getByRole('button', { name: 'Close 100%', exact: true }).click();
    await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
    await continueInWallet(page);
    await expect(close).toHaveCount(0, { timeout: 20_000 });
  });
  expect(await positionOf(owner)).toBeNull();
  await expect(page.getByTestId('loss-cooldown-confirm')).toHaveCount(0);
  await expect(page.getByTestId('loss-cooldown-refused')).toHaveCount(0);

  // "Warn me" loosens the rule, so it waits 24 hours (TEST clock: the age door moves only the waiting change back).
  await openRules(page);
  await expect(await saveCooldown(page, { mode: 'Warn me', minutes: '30' })).toContainText(
    'Saved. It loosens your cool-down, so it waits 24 hours, until',
  );
  const waiting = await coolView();
  expect(waiting).toMatchObject({ active: { mode: 'blocking', minutes: 30 }, pending: { terms: { mode: 'advisory', minutes: 30 } } });
  await ageRecord('trade', 'cool-down', owner, Math.min(DAY_MS, Date.parse(waiting.pending.effectiveAt) - Date.now() + 1_000));
  const warn = await coolView();
  expect(warn).toMatchObject({ active: { mode: 'advisory', minutes: 30 }, pending: null });
  const newest = await venueLastLosingClose(owner);
  expect(warn.cooling.lossFillId).toBe(newest.fillId);
  expect(warn.cooling.endsAt).toBe(new Date(Date.parse(newest.filledAt) + 30 * MINUTE).toISOString());
  await openRules(page);
  await expect(section.getByTestId('loss-cooldown-state')).toHaveText('On: warn me for 30 minutes after a losing close', {
    timeout: 20_000,
  });
  await expect(section.getByTestId('loss-cooldown-cooling')).toHaveAttribute('data-ends-at', warn.cooling.endsAt);

  // With "Warn me" an opening order asks a confirm naming the rule, and goes once ticked.
  await openDesk(page);
  const restingBefore = (await openOrders(owner)).filter((o) => !o.reduceOnly && o.side === 'buy').length;
  const signedWarn = signatures(wallet);
  const warned = await reviewLong(page, '0.1', '2000');
  const confirm = warned.getByTestId('loss-cooldown-confirm');
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await expect(confirm).toHaveAttribute('data-ends-at', warn.cooling.endsAt);
  await expect(confirm).toHaveAttribute('data-loss-at', warn.cooling.lossAt);
  await expect(confirm).toContainText('A close at');
  await expect(confirm).toContainText('lost money; your cool-down of 30 minutes runs until');
  const open = warned.getByRole('button', { name: 'Open long', exact: true });
  await warned.getByTestId('daily-loss-confirm').getByRole('checkbox').check();
  await expect(open).toBeDisabled();
  await confirm.getByRole('checkbox', { name: 'Open it anyway, inside my cool-down after a loss', exact: true }).check();
  await expect(open).toBeEnabled();
  await open.click();
  await continueInWallet(page);
  await expect(warned.getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 15_000 });
  expect(signatures(wallet) - signedWarn).toBe(1);
  expect((await openOrders(owner)).filter((o) => !o.reduceOnly && o.side === 'buy')).toHaveLength(restingBefore + 1);
  await ledgerUntouched(state());
});

/** svc-trade's own record of the trade limit: its terms, a change waiting, and the opening orders it counts. */
async function tradeLimitView() {
  const s = state();
  const me = await api(s.account);
  const res = await me.get(`/api/trade/trpc/tradeLimit.get?input=${encodeURIComponent(JSON.stringify({ owner: s.owner }))}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/** The TEST venue's own order history: the opening orders (not reduce-only, placed by the person) since `fromIso`, oldest first. */
async function venueOpeningOrders(owner, fromIso) {
  return (await venueRecord(owner, '/order-history')).value
    .filter(
      (r) => r.order.symbol === SYMBOL && !r.order.reduceOnly && (r.order.origin ?? 'user') === 'user' && r.order.status !== 'rejected',
    )
    .filter((r) => Date.parse(r.placedAt) >= Date.parse(fromIso))
    .sort((a, b) => Date.parse(a.placedAt) - Date.parse(b.placedAt));
}

/** Ticks each confirm the earlier rules ask while they hold (the daily loss limit's, the cool-down's), as they come. */
async function tickEarlierRules(sheet) {
  for (const id of ['daily-loss-confirm', 'loss-cooldown-confirm']) {
    const box = sheet.getByTestId(id).getByRole('checkbox');
    if ((await box.count()) > 0) await box.check();
  }
}

test(`${J} #8 turns on "Trade limit" with at most TEST 3 opening orders an hour and 10 a day, then sends a fourth opening order within the hour: off until set; the fourth is warned or refused by the chosen mode, naming the count, the limit and when the hour resets; a reducing order is never counted or held; any help text names example numbers as examples, never as a default`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const { owner } = state();

  // Off until set; the form opens empty, its help naming example numbers as an example only.
  await openRules(page);
  const section = page.getByTestId('trade-limit');
  const ruleState = section.getByTestId('trade-limit-state');
  await expect(ruleState).toHaveText('Off', { timeout: 20_000 });
  await expect(ruleState).toHaveAttribute('data-mode', 'off');
  expect(await tradeLimitView()).toMatchObject({ active: null, pending: null, countsFrom: null, counted: null });
  await section.getByRole('button', { name: 'Turn on', exact: true }).click();
  const f = page.getByTestId('trade-limit-form');
  const perHour = f.getByRole('textbox', { name: 'Opening orders an hour', exact: true });
  const perDay = f.getByRole('textbox', { name: 'Opening orders a day', exact: true });
  await expect(perHour).toHaveValue('');
  await expect(perDay).toHaveValue('');
  await expect(f).toContainText('For example, 3 an hour and 10 a day: an example only, not a default.');
  const modes = f.getByRole('group', { name: 'Past the limit', exact: true });
  await expect(modes.getByRole('button', { name: 'Warn me', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await perHour.fill('3');
  await perDay.fill('10');
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('trade-limit-saved')).toHaveText('Saved. It applies now.', { timeout: 15_000 });
  await expect(ruleState).toHaveText('On: warn me past 3 opening orders an hour or 10 opening orders a day');
  const on = await tradeLimitView();
  expect(on).toMatchObject({
    active: { mode: 'advisory', perHour: 3, perDay: 10 },
    pending: null,
    counted: { hour: { count: 0 }, reached: null },
  });

  // Three opening orders within the hour: a TEST market long of 0.1 ETH, then two TEST limit longs resting at 2000.
  const wallet = await openDesk(page);
  const send = async (sheet, outcome, confirm) => {
    await tickEarlierRules(sheet);
    await sheet.getByRole('button', { name: confirm, exact: true }).click();
    await continueInWallet(page);
    await expect(sheet.getByTestId('venue-outcome').last()).toContainText(outcome, { timeout: 15_000 });
    await sheet.getByRole('button', { name: 'Back', exact: true }).click();
  };
  for (const [n, price] of [
    [1, null],
    [2, '2000'],
    [3, '2000'],
  ]) {
    const sheet = await reviewLong(page, '0.1', price);
    await expect(sheet.getByTestId('trade-limit-confirm')).toHaveCount(0);
    await send(sheet, price ? 'Open on the venue.' : 'Filled on the venue.', n === 1 ? 'Open long' : 'Add to long');
    await expect.poll(async () => (await tradeLimitView()).counted.hour.count, { timeout: 15_000 }).toBe(n);
  }
  const three = await tradeLimitView();
  const counted = await venueOpeningOrders(owner, three.countsFrom);
  expect(counted).toHaveLength(3);
  expect(three.counted).toMatchObject({ reached: 'hour', clearsAt: new Date(Date.parse(counted[0].placedAt) + HOUR).toISOString() });

  // "Warn me": the fourth asks a confirm naming the count, the limit and when the hour clears, and goes once ticked.
  const signedWarn = signatures(wallet);
  const fourth = await reviewLong(page, '0.1', '2000');
  const confirm = fourth.getByTestId('trade-limit-confirm');
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await expect(confirm).toHaveAttribute('data-count', '3');
  await expect(confirm).toHaveAttribute('data-limit', '3');
  await expect(confirm).toHaveAttribute('data-clears-at', three.counted.clearsAt);
  await expect(confirm).toContainText('3 opening orders placed in the last hour, against your limit of 3 an hour. The hour clears at');
  await tickEarlierRules(fourth);
  const open = fourth.getByRole('button', { name: 'Add to long', exact: true });
  await expect(open).toBeDisabled();
  await confirm.getByRole('checkbox', { name: 'Open it anyway, past my trade limit', exact: true }).check();
  await expect(open).toBeEnabled();
  await open.click();
  await continueInWallet(page);
  await expect(fourth.getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 15_000 });
  expect(signatures(wallet) - signedWarn).toBe(1);
  await fourth.getByRole('button', { name: 'Back', exact: true }).click();
  await expect.poll(async () => (await tradeLimitView()).counted.hour.count, { timeout: 15_000 }).toBe(4);

  // "Stop new trades" tightens, so it applies at once.
  await openRules(page);
  await f.getByRole('group', { name: 'Past the limit', exact: true }).getByRole('button', { name: 'Stop new trades', exact: true }).click();
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('trade-limit-saved')).toHaveText('Saved. It applies now.', { timeout: 15_000 });
  const stop = await tradeLimitView();
  expect(stop).toMatchObject({
    active: { mode: 'blocking', perHour: 3, perDay: 10 },
    pending: null,
    counted: { hour: { count: 4 }, reached: 'hour' },
  });
  const four = await venueOpeningOrders(owner, stop.countsFrom);
  expect(four).toHaveLength(4);
  // Four in the hour against 3: one more fits once the two oldest are an hour old.
  expect(stop.counted.clearsAt).toBe(new Date(Date.parse(four[1].placedAt) + HOUR).toISOString());

  // A fifth opening order is refused, naming the count, the limit and when the hour clears; nothing is sent.
  await openDesk(page);
  const ordersBefore = await openOrders(owner);
  const signedBefore = signatures(wallet);
  const sent = submits(page);
  const fifth = await reviewLong(page, '0.1', '2000');
  await tickEarlierRules(fifth);
  await fifth.getByRole('button', { name: 'Add to long', exact: true }).click();
  const refused = fifth.getByTestId('trade-limit-refused');
  await expect(refused).toBeVisible({ timeout: 15_000 });
  await expect(fifth.getByTestId('venue-outcome').last()).toHaveAttribute('data-code', 'trade.trade_limit_reached');
  await expect(fifth.getByTestId('venue-outcome').last()).toContainText(
    `your trade limit allows at most 3 opening orders an hour, and 4 were placed in the last hour, so this opening order is refused until ${stop.counted.clearsAt}`,
  );
  await expect(refused).toHaveAttribute('data-count', '4');
  await expect(refused).toHaveAttribute('data-limit', '3');
  await expect(refused).toHaveAttribute('data-clears-at', stop.counted.clearsAt);
  await expect(refused).toContainText(
    '4 opening orders placed in the last hour, against your limit of 3 an hour, so this opening order was refused. Nothing was sent. The hour clears at',
  );
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 });
  await refused.scrollIntoViewIfNeeded();
  await stepPicture();
  expect(signatures(wallet)).toBe(signedBefore);
  expect(sent).toHaveLength(0);
  expect(await openOrders(owner)).toEqual(ordersBefore);
  await fifth.getByRole('button', { name: 'Back', exact: true }).click();

  // A reducing order is never held or counted: half the long closes once, and the count stays at 4.
  const close = row(page).getByTestId('venue-close');
  await close.getByRole('textbox').fill('50');
  await close.getByRole('button', { name: 'Close 50%', exact: true }).click();
  await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true }).click();
  await continueInWallet(page);
  await expect(close.getByTestId('venue-close-outcome')).toContainText('Filled on the venue.', { timeout: 15_000 });
  expect(signatures(wallet) - signedBefore).toBe(1);
  expect(sent).toHaveLength(1);
  expect((await tradeLimitView()).counted.hour.count).toBe(4);
  expect(await venueOpeningOrders(owner, stop.countsFrom)).toHaveLength(4);
  await ledgerUntouched(state());
});

/** Checks a waiting loosening on svc-trade's record and on the page: 24 hours from when it was asked, the old terms in force. */
async function waitsADay(pending, record, askedAt) {
  expect(record.pending).not.toBeNull();
  const at = Date.parse(record.pending.effectiveAt);
  expect(at - askedAt).toBeGreaterThanOrEqual(DAY_MS - 1_000);
  expect(at - Date.now()).toBeLessThanOrEqual(DAY_MS);
  await expect(pending).toHaveAttribute('data-effective-at', record.pending.effectiveAt);
  await expect(pending).toContainText('Waiting 24 hours');
}

test(`${J} #9 loosens either rule (a shorter cool-down, a higher limit, or off), then tightens it: the loosening waits 24 hours, shown with the time it takes effect, as in #5; the tightening takes effect at once`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(480_000);
  await openRules(page);

  // The trade limit as #8 left it: stop new trades past 3 an hour or 10 a day.
  const limit = page.getByTestId('trade-limit');
  const limitState = limit.getByTestId('trade-limit-state');
  const limitPending = limit.getByTestId('trade-limit-pending');
  const limitSaved = page.getByTestId('trade-limit-saved');
  const f = page.getByTestId('trade-limit-form');
  const kept = { mode: 'blocking', perHour: 3, perDay: 10 };
  expect(await tradeLimitView()).toMatchObject({ active: kept, pending: null });
  await expect(limitState).toHaveText('On: stop new trades past 3 opening orders an hour or 10 opening orders a day', { timeout: 20_000 });

  // A higher limit (5 an hour) waits 24 hours, shown with its time; 3 an hour still holds.
  const askedHigher = Date.now();
  await f.getByRole('textbox', { name: 'Opening orders an hour', exact: true }).fill('5');
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(limitSaved).toContainText('Saved. It loosens your trade limit, so it waits 24 hours, until', { timeout: 15_000 });
  await expect(limitPending).toContainText(
    'Asked: stop new trades past 5 opening orders an hour or 10 opening orders a day. Takes effect at',
  );
  const higher = await tradeLimitView();
  expect(higher).toMatchObject({ active: kept, pending: { terms: { mode: 'blocking', perHour: 5, perDay: 10 } } });
  await waitsADay(limitPending, higher, askedHigher);
  await expect(limitPending).toContainText(
    'Until then stop new trades past 3 opening orders an hour or 10 opening orders a day still holds.',
  );
  await expect(limitState).toHaveAttribute('data-per-hour', '3');

  // Off waits 24 hours too, in place of the raise; the limit in force is still 3 an hour, so a fifth opening order in the
  // hour is still refused and nothing is sent.
  const askedOff = Date.now();
  await f.getByRole('button', { name: 'Turn off', exact: true }).click();
  await expect(limitPending).toContainText('Asked: turn the trade limit off. Takes effect at', { timeout: 15_000 });
  await expect(limitSaved).toContainText('Saved. It loosens your trade limit, so it waits 24 hours, until');
  const off = await tradeLimitView();
  expect(off).toMatchObject({ active: kept, pending: { terms: null } });
  await waitsADay(limitPending, off, askedOff);
  await expect(limitState).toHaveAttribute('data-mode', 'blocking');
  expect(off.counted.reached).toBe('hour');
  const wallet = await openDesk(page);
  const signedBefore = signatures(wallet);
  const sent = submits(page);
  const held = await reviewLong(page, '0.1', '2000');
  await tickEarlierRules(held);
  await held.getByRole('button', { name: 'Add to long', exact: true }).click();
  await expect(held.getByTestId('trade-limit-refused')).toBeVisible({ timeout: 15_000 });
  await expect(held.getByTestId('venue-outcome').last()).toHaveAttribute('data-code', 'trade.trade_limit_reached');
  expect(signatures(wallet)).toBe(signedBefore);
  expect(sent).toHaveLength(0);
  await held.getByRole('button', { name: 'Back', exact: true }).click();

  // The cool-down as #7 left it: warn me for 30 minutes. A shorter one (10 minutes) waits 24 hours; 30 still holds.
  await openRules(page);
  const cool = cooldown(page);
  const coolState = cool.getByTestId('loss-cooldown-state');
  const coolPending = cool.getByTestId('loss-cooldown-pending');
  expect(await coolView()).toMatchObject({ active: { mode: 'advisory', minutes: 30 }, pending: null });
  await expect(coolState).toHaveText('On: warn me for 30 minutes after a losing close', { timeout: 20_000 });
  const askedShorter = Date.now();
  await expect(await saveCooldown(page, { mode: 'Warn me', minutes: '10' })).toContainText(
    'Saved. It loosens your cool-down, so it waits 24 hours, until',
  );
  await expect(coolPending).toContainText('Asked: warn me for 10 minutes. Takes effect at');
  const shorter = await coolView();
  expect(shorter).toMatchObject({ active: { mode: 'advisory', minutes: 30 }, pending: { terms: { mode: 'advisory', minutes: 10 } } });
  await waitsADay(coolPending, shorter, askedShorter);
  await expect(coolPending).toContainText('Until then warn me for 30 minutes still holds.');
  await expect(coolState).toHaveAttribute('data-minutes', '30');

  // Then tightened (45 minutes): at once, and the waiting change is gone.
  await expect(await saveCooldown(page, { mode: 'Warn me', minutes: '45' })).toHaveText('Saved. It applies now.');
  await expect(coolState).toHaveText('On: warn me for 45 minutes after a losing close');
  await expect(coolPending).toHaveCount(0);
  expect(await coolView()).toMatchObject({ active: { mode: 'advisory', minutes: 45 }, pending: null });
  // The picture: the trade limit's loosening waiting with its time beside the cool-down's tightening applied now.
  await expect(limitPending).toContainText('Asked: turn the trade limit off. Takes effect at');
  await stepPicture();

  // The trade limit tightened (2 an hour): at once, and its waiting off is gone.
  await f.getByRole('textbox', { name: 'Opening orders an hour', exact: true }).fill('2');
  await f.getByRole('textbox', { name: 'Opening orders a day', exact: true }).fill('10');
  await f.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(limitSaved).toHaveText('Saved. It applies now.', { timeout: 15_000 });
  await expect(limitState).toHaveText('On: stop new trades past 2 opening orders an hour or 10 opening orders a day');
  await expect(limitPending).toHaveCount(0);
  expect(await tradeLimitView()).toMatchObject({ active: { mode: 'blocking', perHour: 2, perDay: 10 }, pending: null });
  await ledgerUntouched(state());
});

/** The TEST venue's own record of the account's mode and its spot and perps USDC. */
const modeOf = async (owner) => (await venueRecord(owner, '/account-mode')).value;
const usdcIn = (rows) => rows?.find((b) => b.asset === 'USDC') ?? { free: '0', locked: '0', total: '0' };
const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** The limit as svc-trade counts it and as Risk rules shows it: the figures #10 holds unchanged. */
async function limitStatus(page, session) {
  const view = await limitView(session);
  const section = rules(page);
  const today = section.getByTestId('daily-loss-today');
  await expect(today).toHaveAttribute('data-loss', view.today.loss, { timeout: 20_000 });
  return {
    view: {
      active: view.active,
      pending: view.pending,
      today: { loss: view.today.loss, reached: view.today.reached, since: view.today.since },
    },
    page: {
      state: await section.getByTestId('daily-loss-state').innerText(),
      mode: await section.getByTestId('daily-loss-state').getAttribute('data-mode'),
      limit: await section.getByTestId('daily-loss-state').getAttribute('data-limit'),
      loss: await today.getAttribute('data-loss'),
      reached: (await section.getByTestId('daily-loss-reached').count()) > 0,
    },
  };
}

/** Moves `amount` TEST USDC on the trading account's own form in `direction`, the wallet signing once; answers the prepared intent. */
async function moveBetween(page, wallet, calls, direction, amount) {
  const move = page.getByTestId('mode-move');
  await move.getByTestId('mode-move-direction').selectOption(direction);
  await move.getByTestId('mode-move-amount').fill(amount);
  await move.getByTestId('mode-move-review').click();
  const asked = signatures(wallet);
  const prepared = calls.of('prepare').length;
  await move.getByTestId('mode-move-sign').click();
  await continueInWallet(page);
  const result = move.locator('[data-accepted]');
  await expect(result).toHaveAttribute('data-accepted', 'true', { timeout: 20_000 });
  expect(signatures(wallet)).toBe(asked + 1);
  const sent = calls.of('prepare').slice(prepared);
  expect(sent).toHaveLength(1);
  expect(sent[0].body.intent).toMatchObject({ kind: 'spot_perps_transfer', direction, asset: 'USDC' });
  expect(sameDecimal(sent[0].body.intent.amount, amount)).toBe(true);
}

test(`${J} #10 moves TEST USDC between spot and perps, and withdraws some, while a limit is set: today's counted loss and the limit's status do not change: only closed trades count`, async ({
  page,
  stepPicture,
}) => {
  // Two signed moves, a second factor set up, a stepped-up withdrawal; all inside one UTC day, so the day's count is one.
  test.setTimeout(420_000 + dayTurnWait(Date.now(), 15 * MINUTE));
  await clearOfDayTurn(page, 15 * MINUTE);
  const s = state();
  const { owner } = s;
  const since = new Date().toISOString();

  // The limit as the earlier steps left it: set, with today's loss counted from the venue's closed trades.
  await openRules(page);
  // A session signed in before the second factor reads svc-trade and the ledger until #10 adds one; adding it ends that
  // session, so the reads after sign in again with the authenticator's next code.
  const session = await api(s.account);
  const before = await limitStatus(page, session);
  expect(before.view.active, 'a daily loss limit is set').not.toBeNull();
  expect(toUnits(before.view.today.loss)).toBe(await venueLoss(owner, before.view.today.since));

  // TEST setup, not this step: the TEST venue holds the account in standard mode (`/test/account-mode`, the simulator's
  // TEST control), where spot and perps are two balances, so there is something to move between them. The simulator
  // changes the mode only with no order open, so the orders #2 to #9 left resting are cancelled first, each signed by
  // the person's own wallet key through our door, one per signed batch; a cancel opens nothing and is no closed trade.
  const key = privateKeyToAccount(s.walletKey);
  // The TEST venue takes a cancel by the order's venue client id only in a batch, off unless its TEST switch sets one.
  expect((await testVenue('/test/switches', { cancelsPerAction: 2 })).status).toBe(200);
  try {
    for (const o of (await venueRecord(owner, '/open-orders')).value)
      await walletDoorAct(session, key, {
        intent: { kind: 'cancel_orders', orders: [{ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId }] },
        actionKey: `cancel:${owner}:${J}-10:${o.venueClientOrderId}`,
        removesStop: true,
      });
  } finally {
    await testVenue('/test/switches', { cancelsPerAction: null });
  }
  expect((await venueRecord(owner, '/open-orders')).value).toEqual([]);
  const set = await testVenue('/test/account-mode', { account: await venueAccount(owner), mode: 'standard' });
  expect(set.status, JSON.stringify(set.body)).toBe(200);
  expect(set.body.value.mode).toBe('standard');

  // Moves TEST 20 USDC from perps to spot, then TEST 10 back, each one signed venue transfer on the trading account.
  const wallet = await goWithWallet(page, '/trade/account');
  await expect(page.getByTestId('account-mode-line')).toHaveText('Account mode: standard', { timeout: 30_000 });
  const calls = doorCalls(page);
  const moved = await modeOf(owner);
  await moveBetween(page, wallet, calls, 'perps_to_spot', '20');
  await moveBetween(page, wallet, calls, 'spot_to_perps', '10');
  const afterMoves = await modeOf(owner);
  expect(toUnits(usdcIn(moved.perps).total) - toUnits(usdcIn(afterMoves.perps).total)).toBe(toUnits('10'));
  expect(toUnits(usdcIn(afterMoves.spot).total) - toUnits(usdcIn(moved.spot).total)).toBe(toUnits('10'));

  // Withdraws TEST 5 USDC to the wallet from the desk's venue account. A venue withdrawal is a stepped-up action, so the
  // person sets up an authenticator app in Security first.
  const { totp } = await totpLib();
  const { secret, step } = await addAuthenticator(page, totp);
  // To the venue's BTC/USDC spot desk from the Markets list, as a trader goes there: the row opens the coin's page, whose
  // Pro Desk key opens the pair's spot desk.
  await page.goto('/trade');
  const grid = page.getByRole('grid', { name: 'Markets', exact: true });
  await expect(grid).toBeVisible({ timeout: 30_000 });
  const more = page.getByRole('button', { name: /^Show \d+ more markets?$/ });
  await expect(grid.getByTestId('mkt-name__ticker').first()).toBeVisible({ timeout: 30_000 });
  while (await more.isVisible()) await more.click();
  const btc = grid.getByRole('row').filter({ has: page.getByTestId('mkt-name__ticker').filter({ hasText: /^BTC\/USDC$/ }) });
  await btc.getByRole('link', { name: /^(Trade|Buy) / }).click();
  await expect(page).toHaveURL(/\/coin\/BTC\?quote=USDC$/, { timeout: 30_000 });
  await page.getByTestId('coin-price-card').getByRole('link', { name: 'Pro Desk', exact: true }).click();
  await expect(page).toHaveURL(/\/trade\/spot\/BTC-USDC$/, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Buy BTC', exact: true })).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole('region', { name: /venue account/i });
  await expect(panel).toBeVisible();
  await connectWhenAsked(page, panel.getByText(owner), panel);
  await expect(panel).toContainText(owner);
  const perpsBefore = usdcIn((await modeOf(owner)).perps);
  const asked = wallet.requests.length;
  await panel.getByRole('button', { name: /^Withdraw/ }).click();
  const withdraw = page.getByRole('dialog', { name: /withdraw/i });
  await withdraw.getByRole('textbox', { name: /^Amount/ }).fill('5');
  await withdraw
    .getByRole('button', { name: /withdraw|sign|confirm/i })
    .last()
    .click();
  const stepUp = page.getByRole('dialog', { name: 'Confirm it’s you', exact: true });
  await expect(stepUp).toBeVisible();
  const next = await nextCode(totp, secret, step);
  await stepUp.getByLabel('Authenticator code or recovery code', { exact: true }).fill(next.code);
  await stepUp.getByRole('button', { name: 'Confirm', exact: true }).click();
  await continueInWallet(page);
  await expect.poll(() => wallet.requests.length, { timeout: 20_000 }).toBe(asked + 1);
  expect(wallet.requests.at(-1).method).toBe('eth_signTypedData_v4');
  const shownWithdrawal = page.getByTestId('venue-withdrawal').first();
  await expect(shownWithdrawal).toContainText(/pending|done/i, { timeout: 20_000 });
  const nonce = await shownWithdrawal.getAttribute('data-nonce');
  expect(nonce, 'the withdrawal names the venue nonce it was signed with').toBeTruthy();
  const w = (await venueRecord(owner, '/withdrawal', { nonce })).value;
  expect(w).toMatchObject({ asset: 'USDC', destination: owner });
  expect(toUnits(w.amount)).toBe(toUnits('5'));
  const fee = w.fee.known ? toUnits(w.fee.value) : 0n;
  // The venue took the amount and its fee from perps, where the withdrawal is drawn.
  expect(toUnits(perpsBefore.total) - toUnits(usdcIn((await modeOf(owner)).perps).total)).toBe(toUnits('5') + fee);

  // None of it is a trade: the venue has no fill since the step began, so nothing closed and nothing counts.
  expect((await venueRecord(owner, '/fills', { since })).value).toEqual([]);

  // Today's counted loss and the limit's status, in svc-trade's record and on Risk rules: as they were.
  await goWithWallet(page, RULES);
  const signedIn = await api(s.account, { totpCode: (await nextCode(totp, secret, next.step)).code });
  const after = await limitStatus(page, signedIn);
  expect(after).toEqual(before);
  expect(toUnits(after.view.today.loss)).toBe(await venueLoss(owner, after.view.today.since));
  await stepPicture();
  expect(await signedIn.balances()).toEqual(s.ledger);
});
