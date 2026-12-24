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

