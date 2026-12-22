// World: book, gates, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, journeyState, toUnits, fromUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { MINUTE, cycleGap, minuteStart } from './clock.mjs';
import { twoPerson } from '../../../../tooling/scripts/local-test-gates.mjs';
import {
  continueInWallet,
  openVenueDesk,
  otherTraderKey,
  otherTraderRun,
  sameDecimal,
  testDeposit,
  testVenue,
  tradePayloadHash,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { confirmArm } from './venue-exits.mjs';

// J-charts-desk-25 "I trade from the futures desk's chart: every stop and target drawn, my alerts, a candle countdown,
// size in dollars and sounds", in the running app. One test per step, titled "J-charts-desk-25 #<n>", run in order in one
// signed-in browser on one TEST account under the launch money model: the person's TEST USDC, position and orders are in
// their own account on the stack's TEST venue simulator (packages/venue-sim); the ledger holds none of it.
//
// XCDK-PERP is this journey's own TEST perpetual (packages/venue-sim/src/instruments/0210-XCDK-PERP.ts): priced by its TEST
// oracle at 100, so a fill never moves its mark, its TEST makers' ladder around 100 a tenth apart, and only this file
// trades it, so its stops, its resting entry and its lowered leverage cap reach no other journey. Its TEST prints from
// 86 to 114 over the last hours are the chart's history, so every line of the Starts line sits inside the drawn range.
// Every order, trigger and fill is read from the TEST venue itself, never typed here.
//
// Sounds: the desk makes its sounds with the browser's own audio (shared/tone.ts). The page records the pitch of each
// note the browser is asked to play (OscillatorNode.start), and changes nothing it plays: a sound heard is its notes.
const J = 'J-charts-desk-25';
const SYMBOL = 'XCDK-PERP';
const BASE = 'XCDK';
const DESK = `/trade/futures?symbol=${SYMBOL}`;
const MARK = '100';
const LEVERAGE = '5';
const POSITION = '2';
const PART = '0.5';
const STOPS = ['88', '90'];
const TARGETS = ['110', '112'];
const TRAIL = '6';
const ALERT = '105';
/** The venue's cap on XCDK-PERP's leverage, and the one #5 lowers it to (TEST control), under the 5x the person holds. */
const CAP_BPS = 200_000;
const LOWER_CAP_BPS = 20_000;
/** shared/tone.ts via perps/desk-sounds.ts: the notes of a fill and of a refusal, in hertz. */
const FILLED_NOTES = [659, 988];
const REFUSED_NOTES = [294, 208];
/** The desk's ready note, Loading's sound: a separate choice, on as the desk ships, so it may play once as the desk opens. */
const READY_NOTES = [587];
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'serial' });
venueForThisFile(test);

let page;
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  page = await context.newPage();
  await page.addInitScript(() => {
    const heard = [];
    Object.defineProperty(window, '__deskNotes', { value: heard });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      heard.push(Math.round(this.frequency.value));
      return start.apply(this, args);
    };
  });
});
test.afterAll(async () => {
  await page?.context().close();
  await putBack().catch(() => undefined);
});

/** XCDK-PERP as the stack starts it: its mark at 100, its makers' ladder around it, its leverage cap at 20x. */
async function putBack() {
  await testVenue('/test/set-mark', { symbol: SYMBOL, price: MARK });
  await testVenue('/test/ladder-mid', { symbol: SYMBOL, price: MARK });
  await testVenue('/test/market-leverage', { symbol: SYMBOL, maxLeverageBps: CAP_BPS });
}

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey || !s.owner) throw new Error(`${J} #1 made no account, wallet and position to act on`);
  return s;
}

// ── the TEST venue, read directly ──

const positionOf = async (owner) => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL) ?? null;
const openOrders = async (owner) => (await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === SYMBOL);
const byClientId = async (owner, venueClientOrderId) => (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId })).value;
const fillsSince = async (owner, since) => (await venueRecord(owner, '/fills', { since })).value.filter((f) => f.symbol === SYMBOL);
/** Our record of the person's protections: the venue's trigger orders our door sent and our engine's stops. */
async function protections(account, owner) {
  const { status, body } = await (await api(account)).get(`/api/v1/venue/protections?owner=${owner}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return body.protections.filter((p) => p.symbol === SYMBOL);
}
async function until(read, ok, what, ms = 30_000) {
  let last;
  await expect
    .poll(
      async () => {
        last = await read();
        return ok(last);
      },
      { message: what, timeout: ms, intervals: [500] },
    )
    .toBe(true);
  return last;
}
const funded = async (address, amount) => {
  const { chainId } = await venueInfo();
  expect(await testDeposit(address, 'USDC', amount, `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
};

// ── the desk ──

const ticket = () => page.getByTestId('venue-ticket');
const review = () => page.getByTestId('venue-review');
const row = () => page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
/** Every note the browser has been asked to play since the page opened, in order. */
const notes = () => page.evaluate(() => [...window.__deskNotes]);
/** The desk's next `n` reads of the account's fills from the venue: each one would play a fill not yet heard. */
async function fillsReads(n) {
  for (let i = 0; i < n; i += 1)
    await page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/venue/fills') && r.ok(), { timeout: 30_000 });
}

async function connectedAt(path) {
  const s = state();
  await page.goto(path);
  const connect = page.getByRole('button', { name: 'Connect TEST Wallet', exact: true });
  const address = page.getByTestId('venue-wallet-address');
  await expect(address.or(connect)).toBeVisible({ timeout: 30_000 });
  if (await connect.isVisible()) await connect.click();
  await expect(address).toHaveText(new RegExp(`^${s.owner}$`, 'i'));
  return s;
}

async function openDesk() {
  const s = await connectedAt(DESK);
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(SYMBOL, { timeout: 30_000 });
  await expect(page.getByTestId('pc-host').locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return s;
}

async function chooseType(name) {
  if (name === 'Limit' || name === 'Market')
    return ticket().getByTestId('venue-order-types').getByRole('button', { name, exact: true }).click();
  await ticket().getByRole('combobox', { name: 'Order type', exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

/** Approves the builder fee in the review where the venue still asks for it; once signed, it is not asked again. */
async function builderFeeIfAsked(sheet) {
  const approval = sheet.locator('[data-line="builder-approval"]');
  await expect(approval.or(sheet.getByRole('button', { name: /^(Open|Add to) (long|short)$/ })).first()).toBeVisible();
  if ((await approval.count()) === 0 || /Signed, up to/.test(await approval.innerText())) return;
  await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
  await continueInWallet(page);
  await expect(approval).toHaveText(/Signed, up to/, { timeout: 15_000 });
}

/** A market long of `size` XCDK from the ticket, signed and sent; the venue's fill awaited. */
async function marketLong(size, confirm = 'Open long') {
  await ticket().getByRole('button', { name: 'Long', exact: true }).click();
  await chooseType('Market');
  await ticket()
    .getByRole('textbox', { name: `Size (${BASE})`, exact: true })
    .fill(size);
  await ticket().getByRole('textbox', { name: 'Worst price (slippage limit)', exact: true }).fill('101');
  await ticket().getByRole('button', { name: 'Review long', exact: true }).click();
  await expect(review()).toBeVisible();
  await builderFeeIfAsked(review());
  await review().getByRole('button', { name: confirm, exact: true }).click();
  await continueInWallet(page);
  await expect(review().getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 15_000 });
  await review().getByRole('button', { name: 'Back', exact: true }).click();
}

/** A market long the venue refuses at once (its leverage cap is under the person's), before anything is signed. */
async function refusedLong() {
  await ticket().getByRole('button', { name: 'Long', exact: true }).click();
  await chooseType('Market');
  await ticket()
    .getByRole('textbox', { name: `Size (${BASE})`, exact: true })
    .fill('0.1');
  await ticket().getByRole('textbox', { name: 'Worst price (slippage limit)', exact: true }).fill('101');
  await ticket().getByRole('button', { name: 'Review long', exact: true }).click();
  await expect(ticket().getByRole('alert')).toContainText(
    `The venue refused it: ${SYMBOL} allows at most ${LOWER_CAP_BPS / 10_000}x; ${LEVERAGE}x is above its cap`,
    { timeout: 15_000 },
  );
  await expect(page.getByRole('dialog', { name: 'Check before you sign', exact: true })).toHaveCount(0);
}

/** The position's exit orders dialog, from its row on the Positions table. */
async function exitOrders() {
  await row()
    .getByRole('button', { name: `Exit orders ${SYMBOL}`, exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: `Exit orders for ${SYMBOL}`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function arm(dialog, kind, fields) {
  await dialog.getByRole('button', { name: kind, exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
  for (const [label, value] of fields) await dialog.getByRole('textbox', { name: label, exact: true }).fill(value);
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/venue/protections') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Arm exit order', exact: true }).click();
  await confirmArm(page);
  return sent;
}

/** The desk's settings, open at one page of them. */
async function settingsAt(tab) {
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  await page.getByTestId(`perps-settings-tab-${tab}`).click();
}
async function closeSettings() {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-settings-tab-display')).toHaveCount(0);
}

/**
 * Every protection line the chart draws for the position, as [kind, price]: the first stop and first target are the
 * lines that drag (ExitLines), every other one is in the chart's list of the lines it draws for the account.
 */
async function protectionLines() {
  const lines = [];
  for (const [testId, kind] of [
    ['exit-line-stop', 'stop'],
    ['exit-line-target', 'target'],
  ])
    for (const handle of await page.getByTestId(testId).all())
      lines.push([kind, fromUnits(toUnits(await handle.getAttribute('data-price')))]);
  const KINDS = { 'Stop market': 'stop', 'Take profit': 'target', 'Trailing stop': 'trailing' };
  for (const li of await page.getByTestId('chart-account-line').all()) {
    const said = /^(Stop market|Take profit|Trailing stop) (sell|buy) [\d.]+ at /.exec(await li.innerText());
    if (said) lines.push([KINDS[said[1]], fromUnits(toUnits(await li.getAttribute('data-price')))]);
  }
  return lines.sort((a, b) => `${a}`.localeCompare(`${b}`));
}

// ── the Starts line ──

/** The chart's history on XCDK-PERP: a TEST print a minute for five hours, between 86 and 114. */
async function seedPrints() {
  const nowMin = minuteStart(Date.now());
  const entries = [];
  for (let i = 0; i < 300; i += 1) {
    const price = (100 + 14 * Math.sin(i / 20)).toFixed(2);
    entries.push({
      tradedAt: new Date(nowMin - (305 - i) * MINUTE).toISOString(),
      price,
      amount: '0.1',
      takerSide: i % 2 ? 'buy' : 'sell',
    });
  }
  const seeded = await testVenue('/test/seed-prints', { symbol: SYMBOL, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
}

/**
 * TEST setup, not a step (the Starts line): signed in on the futures desk with a connected TEST wallet; a TEST long of 2
 * XCDK with two stops, two targets and a trailing stop; one price alert on the same market.
 */
async function startsLine() {
  await putBack();
  await seedPrints();
  const account = await signUp(page, 'jcd25');
  await verify(page, account);
  const walletKey = testWalletKey();
  const wallet = await openVenueDesk(page, account, DESK, walletKey);
  const owner = wallet.address.toLowerCase();
  run.reset({ account, walletKey, owner });
  await funded(owner, '3000');
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill(LEVERAGE);
  await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });
  await marketLong(POSITION);
  expect(sameDecimal((await positionOf(owner)).size, POSITION)).toBe(true);
  await expect(row()).toBeVisible({ timeout: 20_000 });

  const dialog = await exitOrders();
  for (const [kind, price] of [...STOPS.map((p) => ['Stop loss', p]), ...TARGETS.map((p) => ['Take profit', p])]) {
    const answer = await arm(dialog, kind, [
      ['Size to close', PART],
      ['Trigger price', price],
    ]);
    expect(answer.status(), await answer.text()).toBe(200);
    await continueInWallet(page);
    await expect(dialog.getByTestId('protection-outcome')).toHaveText('Armed on the venue.', { timeout: 15_000 });
  }
  await dialog.getByRole('button', { name: 'Trailing stop', exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
  const permission = dialog.getByRole('region', { name: 'Agent permission', exact: true });
  await permission.getByRole('button', { name: 'Approve the agent permission in your wallet', exact: true }).click();
  await continueInWallet(page);
  await expect(permission).toContainText('Approved on the venue.', { timeout: 15_000 });
  const trailing = await arm(dialog, 'Trailing stop', [
    ['Size to close', PART],
    ['Trailing distance', TRAIL],
  ]);
  expect(trailing.status(), await trailing.text()).toBe(201);
  await page.keyboard.press('Escape');

  // The one price alert on XCDK-PERP, made from the desk's alerts.
  await page.getByTestId('perps-alerts-bell').click();
  const alerts = page.getByTestId('perps-alerts');
  await alerts.getByRole('button', { name: 'Add alert', exact: true }).first().click();
  const alertDialog = page.getByTestId('perps-alert-dialog');
  await alertDialog.getByRole('textbox', { name: 'Target price', exact: true }).fill(ALERT);
  await alertDialog.getByTestId('perps-alert-save').click();
  await expect(alertDialog).toHaveCount(0, { timeout: 15_000 });
  await expect(alerts.getByTestId('perps-alert-row').filter({ hasText: SYMBOL })).toHaveCount(1);
  await page.keyboard.press('Escape');
}

// ── the steps ──

test(`${J} #1 looks at the chart: a line for each of the two stops, the two targets and the trailing stop, each drawn once`, async ({
  stepPicture,
}) => {
  test.setTimeout(420_000);
  await startsLine();
  const { account, owner } = state();
  // What the venue and our engine hold: two stops and two targets resting on the venue, the trailing stop on our engine.
  const triggers = (await openOrders(owner)).filter((o) => o.trigger);
  expect(triggers.map((o) => [o.trigger.role, fromUnits(toUnits(o.trigger.price)), fromUnits(toUnits(o.amount))]).sort()).toEqual(
    [...STOPS.map((p) => ['stop_loss', p, PART]), ...TARGETS.map((p) => ['take_profit', p, PART])].sort(),
  );
  const trail = (await protections(account, owner)).find((p) => p.kind === 'trailing_stop');
  expect(trail).toMatchObject({ restsOn: 'engine', status: 'armed' });
  const trailAt = fromUnits(toUnits(trail.currentTrigger ?? trail.triggerPrice));
  expect(toUnits(trailAt) > 0n).toBe(true);

  await page.goto(DESK);
  await openDesk();
  const expected = [...STOPS.map((p) => ['stop', p]), ...TARGETS.map((p) => ['target', p]), ['trailing', trailAt]].sort((a, b) =>
    `${a}`.localeCompare(`${b}`),
  );
  await expect.poll(protectionLines, { timeout: 30_000 }).toEqual(expected);
  // The two lines that drag are on the chart's plot, not off its edge.
  for (const testId of ['exit-line-stop', 'exit-line-target']) await expect(page.getByTestId(testId)).toBeInViewport();
  await stepPicture(page);
});

test(`${J} #2 turns on Show alerts in the chart settings, then off: on, a line at the alert's price; off, the line goes and the alert stays in the alerts panel`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await openDesk();
  const line = page.getByTestId('chart-alert-line');
  const toggle = page.getByTestId('perps-settings-chart-alertLevels');
  await settingsAt('chart-display');
  // Settings start with alerts shown; the person turns them off first, so that turning them on is seen to draw the line.
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await closeSettings();
  await expect(line).toHaveCount(0);

  // On: one line, at the alert's price.
  await settingsAt('chart-display');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await closeSettings();
  await expect(line).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(async () => sameDecimal(await line.getAttribute('data-price'), ALERT)).toBe(true);
  await expect(line).toContainText(ALERT);
  await expect(line).toBeInViewport();

  // Off: the line goes, and the alert stays in the alerts panel, still set at its price.
  await settingsAt('chart-display');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await closeSettings();
  await expect(line).toHaveCount(0);
  await page.getByTestId('perps-alerts-bell').click();
  const kept = page.getByTestId('perps-alerts').getByTestId('perps-alert-row').filter({ hasText: SYMBOL });
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText(ALERT);
  await stepPicture(page);
  await page.keyboard.press('Escape');
});

test(`${J} #3 turns on Countdown to the next candle: the price label shows the time left until the current candle closes, counting down`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  // The chart's interval, as the desk asks the venue for its candles.
  const asked = [];
  const listen = (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith('/venue/candles') && url.searchParams.get('symbol') === SYMBOL) asked.push(url.searchParams.get('interval'));
  };
  page.on('request', listen);
  await page.goto(DESK);
  await openDesk();
  await expect.poll(() => asked.length, { timeout: 20_000 }).toBeGreaterThan(0);
  page.off('request', listen);
  const interval = asked.at(-1);
  const UNIT = { m: 60, h: 3600, d: 86_400 };
  const step = /^(\d+)([mhd])$/.exec(interval);
  expect(step, `the chart's interval ${interval}`).toBeTruthy();
  const stepSeconds = Number(step[1]) * UNIT[step[2]];

  const countdown = page.getByRole('timer');
  await expect(countdown).toBeVisible({ timeout: 20_000 });
  await settingsAt('chart-price');
  const toggle = page.getByTestId('perps-settings-chart-countdown');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await closeSettings();
  await expect(countdown).toHaveCount(0);
  await settingsAt('chart-price');
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await closeSettings();
  await expect(countdown).toBeVisible({ timeout: 20_000 });

  /** The countdown's seconds, and the seconds this clock says are left in the current candle of the chart's interval. */
  const read = async () => {
    // The words and the name read together, at one moment, from the same element.
    const { text, name } = await countdown.evaluate((el) => ({ text: el.textContent.trim(), name: el.getAttribute('aria-label') }));
    const now = Date.now() / 1000;
    expect(name).toBe(`Candle closes in ${text}`);
    const parts = /^(?:(\d+)h )?(\d+)m(?: (\d+)s)?$/.exec(text);
    expect(parts, `the countdown reads ${text}`).toBeTruthy();
    const shown = Number(parts[1] ?? 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3] ?? 0);
    // Never more than one candle's length nor nothing, so a countdown off by a whole candle fails the gap below.
    expect(shown, `the countdown reads ${text}`).toBeGreaterThan(0);
    expect(shown, `the countdown reads ${text}`).toBeLessThanOrEqual(stepSeconds);
    return { shown, left: stepSeconds - (now % stepSeconds) };
  };
  const first = await read();
  // The time left until the current candle closes, to the second the label was read on; a read across a candle's close
  // compares the two round the candle's length (cycleGap), as the clock turns over.
  expect(cycleGap(first.shown, first.left, stepSeconds)).toBeLessThanOrEqual(2);
  // Counting down: it shows less as the seconds pass (or the next candle's whole length, just after a close), and is
  // still the time left by this clock.
  const fell = async () => (first.shown - (await read()).shown + stepSeconds) % stepSeconds;
  await expect.poll(fell, { timeout: 10_000, intervals: [500] }).toBeGreaterThanOrEqual(2);
  const later = await read();
  expect(cycleGap(later.shown, later.left, stepSeconds)).toBeLessThanOrEqual(2);
  expect((first.shown - later.shown + stepSeconds) % stepSeconds).toBeLessThanOrEqual(stepSeconds / 2);
  // Under the main market's price label, on the chart's price scale.
  const label = await countdown.boundingBox();
  const plot = await page.getByTestId('pc-host').boundingBox();
  expect(label.x + label.width).toBeGreaterThan(plot.x + plot.width / 2);
  expect(label.y).toBeGreaterThanOrEqual(plot.y);
  expect(label.y + label.height).toBeLessThanOrEqual(plot.y + plot.height);
  await stepPicture(page);
});

test(`${J} #4 types an order size in dollars and opens the review: the size in dollars and in the base asset; the order sent is the base size shown`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { owner } = await openDesk();
  const DOLLARS = '500';
  const PRICE = '95';
  // 500 USDC at 95 is 5.263… XCDK; the venue's step is 0.1, so 5.2 is sent, worth 494 USDC.
  const SENT = '5.2';
  const WORTH = '494';
  const before = new Set((await openOrders(owner)).map((o) => o.venueOrderId));
  await ticket().getByRole('button', { name: 'Long', exact: true }).click();
  await chooseType('Limit');
  await ticket().getByRole('textbox', { name: 'Price', exact: true }).fill(PRICE);
  await ticket().getByTestId('perps-ticket-unit').selectOption('quote');
  await ticket().getByRole('textbox', { name: 'Size (USDC)', exact: true }).fill(DOLLARS);
  const sized = ticket().getByTestId('perps-ticket-value-size');
  await expect(sized).toHaveAttribute('data-size', SENT);
  // The ticket says what is sent, already rounded down to the venue's step, and what that is worth: never the 500 typed.
  await expect(sized).toHaveText(new RegExp(`^${SENT.replace('.', '\\.')} ${BASE} · ${WORTH}\\.00 USDC( · |$)`));
  await ticket().getByRole('button', { name: 'Review long', exact: true }).click();
  await expect(review()).toBeVisible();
  // The review: the base size, and what it comes to in dollars.
  const size = review().locator('[data-line="order-size"]');
  const value = review().locator('[data-line="order-value"]');
  await expect(size).toHaveText(`${SENT} ${BASE}`);
  await expect(size).toHaveAttribute('data-size', SENT);
  await expect(value).toHaveAttribute('data-value', new RegExp(`^${WORTH}(\\.0+)?$`));
  await expect(value).toContainText(WORTH);
  await expect(value).toContainText('USDC');
  await stepPicture(page);

  // Sent: the venue holds exactly the base size the review showed, at the price typed.
  await builderFeeIfAsked(review());
  await review().getByRole('button', { name: 'Add to long', exact: true }).click();
  await continueInWallet(page);
  await expect(review().getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 15_000 });
  const placed = await until(
    async () => (await openOrders(owner)).filter((o) => !before.has(o.venueOrderId) && !o.trigger),
    (list) => list.length === 1,
    'the order the review sent, resting on the venue',
  );
  expect(placed[0]).toMatchObject({ side: 'buy', type: 'limit', reduceOnly: false });
  expect(sameDecimal(placed[0].amount, SENT)).toBe(true);
  expect(sameDecimal(placed[0].price, PRICE)).toBe(true);
  await review().getByRole('button', { name: 'Back', exact: true }).click();
});

test(`${J} #5 turns on Trading sounds; one TEST order fills and one is refused: a sound for the fill and a different one for the refusal, once each; with the choice off, none`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner } = await openDesk();
  const sound = page.getByTestId('perps-settings-sound-trading');
  await settingsAt('display');
  await expect(sound).not.toBeChecked();
  await sound.check();
  await expect(sound).toBeChecked();
  await closeSettings();
  // The fills the account already had when the desk opened play nothing, however often they are read.
  await fillsReads(2);
  expect((await notes()).filter((note) => !READY_NOTES.includes(note))).toEqual([]);
  const start = (await notes()).length;

  // One TEST order fills: the fill's sound, once, after the venue's record of the fill is read.
  const since = new Date(Date.now() - 1_000).toISOString();
  await marketLong('0.1', 'Add to long');
  expect((await fillsSince(owner, since)).length).toBeGreaterThan(0);
  await expect.poll(async () => (await notes()).slice(start), { timeout: 20_000 }).toEqual(FILLED_NOTES);

  // One is refused: the venue's cap is lowered under the 5x the person holds (TEST control), and their next long is
  // refused by the venue before anything is signed; the refusal's sound, once, and different from the fill's.
  const lowered = await testVenue('/test/market-leverage', { symbol: SYMBOL, maxLeverageBps: LOWER_CAP_BPS });
  expect(lowered.status, JSON.stringify(lowered.body)).toBe(200);
  let off;
  try {
    await refusedLong();
    await expect.poll(async () => (await notes()).slice(start), { timeout: 20_000 }).toEqual([...FILLED_NOTES, ...REFUSED_NOTES]);
    expect(REFUSED_NOTES).not.toEqual(FILLED_NOTES);
    // Once each: nothing more plays while the venue's record is read again.
    await fillsReads(2);
    expect((await notes()).slice(start)).toEqual([...FILLED_NOTES, ...REFUSED_NOTES]);
    await stepPicture(page);

    // With the choice off, none: another fill and another refusal play nothing.
    await settingsAt('display');
    await sound.uncheck();
    await expect(sound).not.toBeChecked();
    await closeSettings();
    off = (await notes()).length;
    await refusedLong();
  } finally {
    const restored = await testVenue('/test/market-leverage', { symbol: SYMBOL, maxLeverageBps: CAP_BPS });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
  }
  const sinceOff = new Date(Date.now() - 1_000).toISOString();
  await marketLong('0.1', 'Add to long');
  expect((await fillsSince(owner, sinceOff)).length).toBeGreaterThan(0);
  await fillsReads(2);
  expect((await notes()).slice(off)).toEqual([]);
});

test(`${J} #6 places a resting entry with a stop and a target, opens another market, and the entry fills: the stop and the target are set at the venue for the filled size`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { owner } = await openDesk();
  const ENTRY = '100';
  const SIZE = '0.8';
  const TP = '115';
  const SL = '85';
  const earlier = new Set((await openOrders(owner)).map((o) => o.venueOrderId));
  // A limit long of 0.8 at 100, between the TEST ladder's best bid (99.9) and best ask (100.1), so it rests unfilled.
  await ticket().getByRole('button', { name: 'Long', exact: true }).click();
  await chooseType('Limit');
  await ticket().getByTestId('perps-ticket-unit').selectOption('base');
  await ticket()
    .getByRole('textbox', { name: `Size (${BASE})`, exact: true })
    .fill(SIZE);
  await ticket().getByRole('textbox', { name: 'Price', exact: true }).fill(ENTRY);
  await ticket().getByRole('textbox', { name: 'Take profit (optional)', exact: true }).fill(TP);
  await ticket().getByRole('textbox', { name: 'Stop loss (optional)', exact: true }).fill(SL);
  await ticket().getByRole('button', { name: 'Review long', exact: true }).click();
  await expect(review()).toBeVisible();
  await builderFeeIfAsked(review());
  await review().getByRole('button', { name: 'Add to long', exact: true }).click();
  await continueInWallet(page);
  await expect(review().getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 15_000 });
  // The take profit and stop loss attached to the resting entry, signed in the wallet.
  await continueInWallet(page);
  await continueInWallet(page);
  await expect(review().getByTestId('venue-attached')).toHaveText(
    'Take profit and stop loss attached to this order: the venue arms them on what it fills',
    { timeout: 15_000 },
  );
  const attached = (await openOrders(owner)).filter((o) => !earlier.has(o.venueOrderId) && o.parentClientOrderId);
  expect(attached.map((o) => o.trigger.role).sort()).toEqual(['stop_loss', 'take_profit']);
  const entryCloid = attached[0].parentClientOrderId;
  const resting = await byClientId(owner, entryCloid);
  expect(resting).toMatchObject({ status: 'open', side: 'buy' });
  expect(sameDecimal(resting.price, ENTRY)).toBe(true);
  expect(sameDecimal(resting.filled, '0')).toBe(true);
  await review().getByRole('button', { name: 'Back', exact: true }).click();

  // Another market opened while the entry rests.
  await page
    .getByTestId('venue-contract-list')
    .getByRole('button', { name: /^BTC-PERP/ })
    .click();
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText('BTC-PERP', { timeout: 20_000 });

  // The entry fills: a second funded TEST wallet sells 0.8 into the resting bid at 100.
  const seller = `j-charts-desk-25-seller-${randomBytes(4).toString('hex')}`;
  const sellerAddress = otherTraderKey(seller).address.toLowerCase();
  await funded(sellerAddress, '3000');
  await otherTraderRun(seller, { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' });
  await otherTraderRun(seller, {
    kind: 'place_order',
    symbol: SYMBOL,
    side: 'sell',
    type: 'limit',
    amount: SIZE,
    price: ENTRY,
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: `order:${sellerAddress}:${seller}:sell`,
  });
  const filled = await until(
    () => byClientId(owner, entryCloid),
    (o) => o?.status === 'filled',
    'the resting entry filled',
  );
  expect(sameDecimal(filled.filled, SIZE)).toBe(true);

  // At the venue: the stop and the target, each set for the 0.8 that filled, reduce-only, waiting at their prices.
  const armed = await until(
    async () => (await openOrders(owner)).filter((o) => o.parentClientOrderId === entryCloid && o.trigger),
    (list) => list.length === 2 && list.every((o) => sameDecimal(o.amount, SIZE)),
    'the stop and the target set at the venue for the filled size',
  );
  expect(armed.map((o) => [o.trigger.role, fromUnits(toUnits(o.trigger.price)), o.trigger.state, o.reduceOnly]).sort()).toEqual([
    ['stop_loss', SL, 'waiting', true],
    ['take_profit', TP, 'waiting', true],
  ]);

  // The person comes back to XCDK-PERP and sees them in the position's exit orders, armed for the filled size.
  await page.goto(DESK);
  await openDesk();
  const dialog = await exitOrders();
  for (const [kind, price] of [
    ['Stop loss', SL],
    ['Take profit', TP],
  ]) {
    const li = dialog
      .getByRole('region', { name: 'Exit orders on this position', exact: true })
      .locator('li')
      .filter({ hasText: `triggers at ${price},` });
    await expect(li).toHaveCount(1);
    await expect(li).toContainText(`${kind} for ${SIZE}: Armed`);
    await expect(li).toHaveAttribute('data-rests-on', 'venue');
    await li.scrollIntoViewIfNeeded();
  }
  await stepPicture(page);
  await page.keyboard.press('Escape');
});

// ── #7: a spot market that offers no Post only ──

const trpcData = (res) => res.json?.result?.data?.json ?? res.json?.result?.data;

/** A TEST spot market of this run's own that offers Good till cancelled and Immediate or cancel only, listed by two operators. */
async function spotWithoutPostOnly(founders) {
  const base = `J25${randomBytes(3).toString('hex').toUpperCase()}`;
  const symbol = `${base}-USDC`;
  const added = await testVenue('/test/market-add', {
    symbol,
    baseAsset: base,
    quoteAsset: 'USDC',
    maxOrderQty: null,
    maxOrderNotional: null,
    timeInForce: ['GTC', 'IOC'],
  });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  const action = 'trade.venue_listing_set';
  const { ctx, sessions } = await founders.ops();
  const venueId = (await venueInfo()).id;
  const opensAt = new Date(Date.now() - 60_000).toISOString();
  const reason = `LOCAL TEST ${J}: list ${symbol}, a spot market with no Post only`;
  const ids = await twoPerson(ctx, sessions, {
    actionType: action,
    targetService: 'svc-trade',
    targetId: `venue-listing:${venueId}:${symbol}`,
    expectedVersion: '0',
    payloadHash: tradePayloadHash({ actionType: action, venueId, symbol, opensAt, expectedVersion: '0', reason }),
    policyVersion: 'trade-venue-markets-v1',
  });
  const res = await ctx.edge.mutate(
    'trade',
    'admin.venueMarkets.listingSet',
    { symbol, opensAt, expectedVersion: '0', reason, ...ids },
    await sessions.a.tradeOpsToken(),
  );
  expect(trpcData(res)?.listing?.version, res.text.slice(0, 300)).toBe(1);
  const market = (await testVenue('/markets', {})).body.value.find((m) => m.symbol === symbol);
  expect(market.timeInForce).toEqual(['GTC', 'IOC']);
  return symbol;
}

/** The spot ticket's time in force as it starts, on a limit order. */
async function spotTicketTif(symbol) {
  await connectedAt(`/trade/spot/${symbol}`);
  const tif = page.getByTestId('venue-tif');
  await expect(tif).toBeVisible({ timeout: 30_000 });
  return tif.getByRole('combobox');
}

test(`${J} #7 sets the spot time in force in the desk settings, then opens the spot ticket: the ticket starts from that choice where the venue offers it`, async ({
  stepPicture,
  founders,
}) => {
  test.setTimeout(300_000);
  const noPostOnly = await spotWithoutPostOnly(founders);
  const btc = (await testVenue('/markets', {})).body.value.find((m) => m.symbol === 'BTC-USDC');
  expect(btc.timeInForce).toContain('ALO');

  await openDesk();
  await settingsAt('orders');
  const spot = page.getByTestId('perps-settings-orders').getByRole('region', { name: 'Spot', exact: true });
  const choice = spot.getByRole('combobox', { name: 'Time in force, Spot', exact: true });
  await choice.click();
  await page.getByRole('option', { name: 'Post only', exact: true }).click();
  await expect(choice).toHaveText(/Post only/);
  await closeSettings();
  // Kept with the account: read back from the desk settings it saved.
  await page.reload();
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  await settingsAt('orders');
  await expect(page.getByTestId('perps-settings-orders').getByRole('combobox', { name: 'Time in force, Spot', exact: true })).toHaveText(
    /Post only/,
  );
  await closeSettings();

  // Where the venue offers it (BTC-USDC offers Post only), the spot ticket starts from it.
  const offered = await spotTicketTif('BTC-USDC');
  await expect(offered).toHaveText(/Post only/);
  await stepPicture(page);

  // Where it doesn't, the ticket starts from Good till cancelled, the venue's own.
  const notOffered = await spotTicketTif(noPostOnly);
  await expect(notOffered).toHaveText(/^Good till cancelled$/);
});
