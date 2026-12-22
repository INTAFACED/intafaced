// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { journeyState, toUnits, fromUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { MINUTE, minuteStart } from './clock.mjs';
import {
  continueInWallet,
  openVenueDesk,
  sameDecimal,
  testDeposit,
  testVenue,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { drawnChart, mainSeries, spyOnCharts } from './chart-drawn.mjs';
import { builderFeeIfAsked, chooseOrderType, exitOrdersOf, protectionsOn } from './perp-desk-orders.mjs';
import { confirmArm } from './venue-exits.mjs';

// intafaced#13831: the chart settings' Trading page and Show alerts, pressed on the futures desk at 1440x900 on a real TEST
// position and resting orders on the stack's TEST venue simulator (packages/venue-sim): the person's TEST USDC, position
// and orders are in their own account there; the ledger holds none of it. Each switch is turned, the chart is seen to
// draw the change (the lines the chart library itself holds, read back by tests/real-app/chart-drawn.mjs, the tag the chart
// draws at the price of each, and the stop, target and entry handles the desk draws over it), the change is found kept after
// a reload, and it is turned back. The Display,
// Price and Data pages and the phone are pressed on the demo world (apps/customer/src/features/trade/screen/perps/desk-fit/
// chart-display-page-draws-keeps.pw.mjs, chart-price-data-pages-draw-keep.pw.mjs, phone-chart-settings-pages-whole.pw.mjs).
//
// XCST-PERP is this file's own TEST perpetual (packages/venue-sim/src/instruments/0220-XCST-PERP.ts): priced by its TEST
// oracle at 100, so a fill never moves its mark, its TEST makers' ladder around 100 a tenth apart, and only this file
// trades it. Its TEST prints from 86 to 114 over the last hours are the chart's history.
//
// The person holds a TEST long of 1 with an exit order of every kind the venue and our engine rest: a stop loss and a
// stop market (each a stop market on the venue), a take profit (a stop market too, by what it sends), a stop limit, and a
// trailing stop on our engine; one resting limit buy; and one price alert. A market order never rests, so the Market
// kind has no line to draw or hide: its switch is pressed and kept, and the other kinds' lines are seen to stay.
const SYMBOL = 'XCST-PERP';
const BASE = 'XCST';
const DESK = `/trade/futures?symbol=${SYMBOL}`;
const LEVERAGE = '5';
const POSITION = '1';
const PART = '0.2';
const STOP_LOSS = '99.8';
const STOP_MARKET = '95';
const STOP_LIMIT = '94';
const STOP_LIMIT_PRICE = '93.9';
const TAKE_PROFIT = '100.4';
const TRAIL = '6';
const LIMIT_BUY = '90';
const LIMIT_SIZE = '0.5';
const ALERT = '105';
const run = journeyState(`chart-settings-trading-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'serial' });
venueForThisFile(test);

let page;
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  await spyOnCharts(page);
});
test.afterAll(async () => {
  await page?.context().close();
});

function state() {
  const s = run.read();
  if (!s.account || !s.owner || !s.trailAt || !s.entryAt) throw new Error('#1 made no account, position and orders to act on');
  return s;
}

const n = (value) => fromUnits(toUnits(String(value)));
const openOrders = async (owner) => (await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === SYMBOL);
const positionOf = async (owner) => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL) ?? null;
// ── the desk ──

const ticket = () => page.getByTestId('venue-ticket');
const review = () => page.getByTestId('venue-review');
const row = () => page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
const host = () => page.getByTestId('perps-chart').getByTestId('pc-host');

async function openDesk() {
  await page.goto(DESK);
  const connect = page.getByRole('button', { name: 'Connect TEST Wallet', exact: true });
  const address = page.getByTestId('venue-wallet-address');
  await expect(address.or(connect)).toBeVisible({ timeout: 30_000 });
  if (await connect.isVisible()) await connect.click();
  await expect(address).toHaveText(new RegExp(`^${state().owner}$`, 'i'));
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(SYMBOL, { timeout: 30_000 });
  await expect.poll(async () => mainSeries(await drawnChart(host()))?.bars.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
}

/** A long of `size` from the ticket, at the market or resting at `price`, signed and sent. */
async function long(size, price = null, confirm = 'Open long') {
  await ticket().getByRole('button', { name: 'Long', exact: true }).click();
  await chooseOrderType(page, ticket(), price ? 'Limit' : 'Market');
  await ticket().getByTestId('perps-ticket-unit').selectOption('base');
  await ticket()
    .getByRole('textbox', { name: `Size (${BASE})`, exact: true })
    .fill(size);
  if (price) await ticket().getByRole('textbox', { name: 'Price', exact: true }).fill(price);
  else await ticket().getByRole('textbox', { name: 'Worst price (slippage limit)', exact: true }).fill('101');
  await ticket().getByRole('button', { name: 'Review long', exact: true }).click();
  await expect(review()).toBeVisible();
  await builderFeeIfAsked(page, review());
  await review().getByRole('button', { name: confirm, exact: true }).click();
  await continueInWallet(page);
  await expect(review().getByTestId('venue-outcome').last()).toContainText(price ? 'Open on the venue.' : 'Filled on the venue.', {
    timeout: 15_000,
  });
  await review().getByRole('button', { name: 'Back', exact: true }).click();
}

/** One exit order of `kind`, judged on the mark, armed from the dialog: on the venue, signed in the wallet. */
async function armOnVenue(dialog, kind, fields) {
  await dialog.getByRole('button', { name: kind, exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
  for (const [label, value] of fields) await dialog.getByRole('textbox', { name: label, exact: true }).fill(value);
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/venue/protections') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Arm exit order', exact: true }).click();
  await confirmArm(page);
  const answer = await sent;
  expect(answer.status(), await answer.text()).toBe(200);
  await continueInWallet(page);
  await expect(dialog.getByTestId('protection-outcome')).toHaveText('Armed on the venue.', { timeout: 15_000 });
}

// ── the settings ──

async function settingsAt(tab) {
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  await page.getByTestId(`perps-settings-tab-${tab}`).click();
  await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
}
async function closeSettings() {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-settings')).toHaveCount(0);
}
const control = (id) => page.getByTestId(`perps-settings-chart-${id}`);
async function isOn(id) {
  const c = control(id);
  return (await c.getAttribute('role')) === 'switch' ? (await c.getAttribute('aria-checked')) === 'true' : c.isChecked();
}
/** Opens the settings at `tab`, sets each control there (id → on), and closes them. */
async function set(tab, wanted) {
  await settingsAt(tab);
  for (const [id, on] of wanted) {
    if ((await isOn(id)) === on) continue;
    await control(id).click();
    await expect.poll(() => isOn(id), id).toBe(on);
  }
  await closeSettings();
}
/** After a reload: each control on `tab` reads as set. */
async function kept(tab, wanted) {
  await settingsAt(tab);
  for (const [id, on] of wanted) await expect.poll(() => isOn(id), id).toBe(on);
  await closeSettings();
}

// ── what the chart draws ──

/** The library's lines on the main series, as [title, price]: held there unseen, each drawn by the chart as a tag. */
const libraryLines = async () => mainSeries(await drawnChart(host())).lines.map((l) => [l.title, n(l.price)]);

/** Every order, exit, entry and liquidation price the chart's tags on show name, as [name, price], in view or past an edge. */
const tagged = async () => {
  const said = await page
    .getByTestId('chart-tags')
    .getByTestId('chart-tag')
    .evaluateAll((tags) => tags.filter((tag) => tag.checkVisibility()).map((tag) => tag.getAttribute('aria-label')));
  return said.flatMap((label) =>
    [...label.matchAll(/(?:^|; )([^:;]+): ([\d,]+\.\d+) USDC/g)].map(([, name, price]) => [name, n(price.replace(/,/g, ''))]),
  );
};
const ORDER_TAG = /^(Stop|Target) on your position$|^(Stop|Target), closes [\d.]+ XCST$|^(Buy|Sell) order, [\d.]+ XCST$/;

/**
 * The trigger prices of every open-order line the chart draws, sorted: the stop and the target that drag (the first of
 * each the venue lists), and every other order's line the library holds, named with its kind and side or as a resting
 * buy or sell. The tags on show name exactly the same orders' prices, or both lists come back.
 */
async function orderPrices() {
  const prices = [];
  for (const id of ['exit-line-stop', 'exit-line-target'])
    for (const handle of await page.getByTestId(id).all()) prices.push(n(await handle.getAttribute('data-held')));
  for (const [title, price] of await libraryLines())
    if (/^(Stop market|Stop limit|Take profit|Trailing stop) (sell|buy) [\d.]+$|^(Buy|Sell) [\d.]+$/.test(title)) prices.push(price);
  const lines = prices.sort();
  const tags = (await tagged())
    .filter(([name]) => ORDER_TAG.test(name))
    .map(([, price]) => price)
    .sort();
  return `${tags}` === `${lines}` ? lines : { lines, tags };
}

/** The open-order lines expected with these kinds shown. */
function pricesOf(kinds) {
  const { trailAt } = state();
  const BY_KIND = {
    market: [],
    limit: [LIMIT_BUY],
    stopMarket: [STOP_LOSS, STOP_MARKET, TAKE_PROFIT],
    stopLimit: [STOP_LIMIT],
    trailingStop: [trailAt],
  };
  return kinds.flatMap((kind) => BY_KIND[kind].map(n)).sort();
}
const KINDS = ['market', 'limit', 'stopMarket', 'stopLimit', 'trailingStop'];

/**
 * The position's lines: the entry's line in the library, which carries only its price; the label on its handle over the
 * chart, with the side, size and result; the liquidation line; and the entry's and the liquidation's tags at the scale.
 */
async function positionDrawn() {
  const lines = await libraryLines();
  const tags = await tagged();
  const { entryAt } = state();
  const handle = page.getByTestId('exit-line-entry');
  return {
    line: lines.filter(([title, price]) => title === '' && price === entryAt).length,
    label: await handle.allTextContents(),
    liquidation: lines.some(([title]) => title === 'Liquidation, est.'),
    entryTags: tags.filter(
      ([name, price]) => /^Long 1(\.0+)? XCST, average entry$/.test(name) && Math.abs(Number(price) - Number(entryAt)) < 0.01,
    ).length,
    liquidationTags: tags.filter(([name]) => name === 'Estimated liquidation price').length,
  };
}
/** The handle's one label: the side and size, then the signed result, in the quote asset or in percent. */
const LONG = { amount: /^Long 1(\.0+)?[+-][\d,.]+$/, percent: /^Long 1(\.0+)?[+-][\d.]+%$/ };
const drawnWith = (label) => ({
  line: 1,
  label: [expect.stringMatching(label)],
  liquidation: true,
  entryTags: 1,
  liquidationTags: 1,
});
const NOT_DRAWN = { line: 0, label: [], liquidation: false, entryTags: 0, liquidationTags: 0 };

// ── the Starts line ──

/** The chart's history on XCST-PERP: a TEST print a minute for five hours, between 86 and 114. */
async function seedPrints() {
  const nowMin = minuteStart(Date.now());
  const entries = [];
  for (let i = 0; i < 300; i += 1)
    entries.push({
      tradedAt: new Date(nowMin - (305 - i) * MINUTE).toISOString(),
      price: (100 + 14 * Math.sin(i / 20)).toFixed(2),
      amount: '0.1',
      takerSide: i % 2 ? 'buy' : 'sell',
    });
  const seeded = await testVenue('/test/seed-prints', { symbol: SYMBOL, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
}

test(`chart settings Trading #1 holds a TEST long with an exit order of each kind, a resting limit buy and an alert: the chart draws a line for each`, async ({
  stepPicture,
}) => {
  test.setTimeout(480_000);
  await testVenue('/test/set-mark', { symbol: SYMBOL, price: '100' });
  await testVenue('/test/ladder-mid', { symbol: SYMBOL, price: '100' });
  await seedPrints();
  const account = await signUp(page, 'csetr');
  await verify(page, account);
  const wallet = await openVenueDesk(page, account, DESK, testWalletKey());
  const owner = wallet.address.toLowerCase();
  run.reset({ account, owner });
  const { chainId } = await venueInfo();
  expect(await testDeposit(owner, 'USDC', '3000', `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill(LEVERAGE);
  await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });
  await long(POSITION);
  expect(sameDecimal((await positionOf(owner)).size, POSITION)).toBe(true);
  await expect(row()).toBeVisible({ timeout: 20_000 });
  await long(LIMIT_SIZE, LIMIT_BUY, 'Add to long');

  const dialog = await exitOrdersOf(page, row(), SYMBOL);
  const size = ['Size to close', PART];
  await armOnVenue(dialog, 'Stop loss', [size, ['Trigger price', STOP_LOSS]]);
  await armOnVenue(dialog, 'Take profit', [size, ['Trigger price', TAKE_PROFIT]]);
  await armOnVenue(dialog, 'Stop market', [size, ['Trigger price', STOP_MARKET]]);
  await armOnVenue(dialog, 'Stop limit', [size, ['Trigger price', STOP_LIMIT], ['Limit price', STOP_LIMIT_PRICE]]);
  await dialog.getByRole('button', { name: 'Trailing stop', exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark', exact: true }).click();
  const permission = dialog.getByRole('region', { name: 'Agent permission', exact: true });
  await permission.getByRole('button', { name: 'Approve the agent permission in your wallet', exact: true }).click();
  await continueInWallet(page);
  await expect(permission).toContainText('Approved on the venue.', { timeout: 15_000 });
  await dialog.getByRole('textbox', { name: 'Size to close', exact: true }).fill(PART);
  await dialog.getByRole('textbox', { name: 'Trailing distance', exact: true }).fill(TRAIL);
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/venue/protections') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Arm exit order', exact: true }).click();
  await confirmArm(page);
  const trailing = await sent;
  expect(trailing.status(), await trailing.text()).toBe(201);
  await page.keyboard.press('Escape');

  await page.getByTestId('perps-alerts-bell').click();
  const alerts = page.getByTestId('perps-alerts');
  await alerts.getByRole('button', { name: 'Add alert', exact: true }).first().click();
  const alertDialog = page.getByTestId('perps-alert-dialog');
  await alertDialog.getByRole('textbox', { name: 'Target price', exact: true }).fill(ALERT);
  await alertDialog.getByTestId('perps-alert-save').click();
  await expect(alertDialog).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press('Escape');

  // What the venue and our engine hold: four trigger orders and the resting buy on the venue, the trailing stop on our engine.
  const resting = await openOrders(owner);
  expect(
    resting
      .filter((o) => o.trigger)
      .map((o) => [o.trigger.role, n(o.trigger.price)])
      .sort(),
  ).toEqual(
    [
      ['stop_loss', n(STOP_LOSS)],
      ['stop_loss', n(STOP_MARKET)],
      ['stop_loss', n(STOP_LIMIT)],
      ['take_profit', n(TAKE_PROFIT)],
    ].sort(),
  );
  expect(resting.filter((o) => !o.trigger).map((o) => [o.side, n(o.price), n(o.amount)])).toEqual([['buy', n(LIMIT_BUY), n(LIMIT_SIZE)]]);
  const trail = (await protectionsOn(account, owner, SYMBOL)).find((p) => p.kind === 'trailing_stop');
  expect(trail).toMatchObject({ restsOn: 'engine', status: 'armed' });
  run.write({ trailAt: n(trail.currentTrigger ?? trail.triggerPrice), entryAt: n((await positionOf(owner)).entryPrice) });

  await openDesk();
  await expect.poll(orderPrices, { timeout: 30_000 }).toEqual(pricesOf(KINDS));
  await expect.poll(positionDrawn, { timeout: 20_000 }).toEqual(drawnWith(LONG.amount));
  await stepPicture(page);
});

test(`chart settings Trading #2 turns off each open-order kind in turn: that kind's lines go and the others stay; kept after a reload; turned back on, they return`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  await openDesk();
  for (const kind of KINDS) {
    await set('chart-trading', [[`orderKinds-${kind}`, false]]);
    await expect.poll(orderPrices, { message: `${kind} off`, timeout: 20_000 }).toEqual(pricesOf(KINDS.filter((k) => k !== kind)));
    if (kind === 'market') continue;
    await set('chart-trading', [[`orderKinds-${kind}`, true]]);
    await expect.poll(orderPrices, { message: `${kind} on`, timeout: 20_000 }).toEqual(pricesOf(KINDS));
  }
  // Two kinds off, kept with the account across a reload.
  await set('chart-trading', [['orderKinds-stopLimit', false]]);
  await page.reload();
  await openDesk();
  await kept('chart-trading', [
    ['orderKinds-market', false],
    ['orderKinds-stopLimit', false],
    ['orderKinds-limit', true],
    ['orderKinds-stopMarket', true],
    ['orderKinds-trailingStop', true],
  ]);
  await expect.poll(orderPrices, { timeout: 20_000 }).toEqual(pricesOf(['limit', 'stopMarket', 'trailingStop']));
  await set('chart-trading', [
    ['orderKinds-market', true],
    ['orderKinds-stopLimit', true],
  ]);
  await expect.poll(orderPrices, { timeout: 20_000 }).toEqual(pricesOf(KINDS));
  await stepPicture(page);
});

test(`chart settings Trading #3 turns off Show open orders: every order line goes and the position's stays, its kinds wait disabled; kept after a reload; on again, every line returns`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await openDesk();
  await set('chart-trading', [['openOrders', false]]);
  await expect.poll(orderPrices, { timeout: 20_000 }).toEqual([]);
  expect(await positionDrawn()).toEqual(drawnWith(LONG.amount));
  await settingsAt('chart-trading');
  for (const kind of KINDS) await expect(control(`orderKinds-${kind}`)).toBeDisabled();
  await closeSettings();
  await page.reload();
  await openDesk();
  await kept('chart-trading', [['openOrders', false]]);
  await expect.poll(orderPrices, { timeout: 20_000 }).toEqual([]);
  await set('chart-trading', [['openOrders', true]]);
  await expect.poll(orderPrices, { timeout: 20_000 }).toEqual(pricesOf(KINDS));
  await stepPicture(page);
});

test(`chart settings Trading #4 turns off Show open positions, then shows the open result in percent: the entry and liquidation lines go and come back, the entry's result reads in percent; both kept after a reload`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await openDesk();
  await set('chart-trading', [['openPositions', false]]);
  await expect.poll(positionDrawn, { timeout: 20_000 }).toEqual(NOT_DRAWN);
  // The orders' lines stay.
  await expect.poll(orderPrices, { timeout: 20_000 }).toEqual(pricesOf(KINDS));
  await set('chart-trading', [
    ['openPositions', true],
    ['pnlUnit-percent', true],
  ]);
  await expect.poll(positionDrawn, { timeout: 20_000 }).toEqual(drawnWith(LONG.percent));
  await set('chart-trading', [['openPositions', false]]);
  await page.reload();
  await openDesk();
  await kept('chart-trading', [
    ['openPositions', false],
    ['pnlUnit-percent', true],
  ]);
  await expect.poll(positionDrawn, { timeout: 20_000 }).toEqual(NOT_DRAWN);
  await set('chart-trading', [['openPositions', true]]);
  await expect.poll(positionDrawn, { timeout: 20_000 }).toEqual(drawnWith(LONG.percent));
  await set('chart-trading', [['pnlUnit-amount', true]]);
  await expect.poll(positionDrawn, { timeout: 20_000 }).toEqual(drawnWith(LONG.amount));
  await stepPicture(page);
});

test(`chart settings Trading #5 turns off Stack labels: the entry's label, a few ticks from the target's, moves from beside it to over it; kept after a reload; on again, beside it`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await openDesk();
  const entry = page.getByTestId('exit-line-entry');
  const target = page.getByTestId('exit-line-target');
  await expect(entry).toBeVisible({ timeout: 20_000 });
  await expect(target).toHaveAttribute('data-held', new RegExp(`^${TAKE_PROFIT}0*$`));
  // The two prices sit closer than a label's height on the chart, so stacked labels are set side by side.
  const near = async () => {
    const [e, t] = [await entry.boundingBox(), await target.boundingBox()];
    return Math.abs(e.y + e.height / 2 - (t.y + t.height / 2)) < e.height;
  };
  expect(await near()).toBe(true);
  const placed = async () => {
    const [e, t] = [await entry.boundingBox(), await target.boundingBox()];
    return e.x >= t.x + t.width ? 'beside' : Math.abs(e.x - t.x) <= 1 ? 'over' : `${e.x} ${t.x} ${t.width}`;
  };
  await expect.poll(placed).toBe('beside');
  await set('chart-trading', [['stackLabels', false]]);
  await expect.poll(placed).toBe('over');
  await page.reload();
  await openDesk();
  await kept('chart-trading', [['stackLabels', false]]);
  await expect.poll(placed, { timeout: 20_000 }).toBe('over');
  await set('chart-trading', [['stackLabels', true]]);
  await expect.poll(placed).toBe('beside');
  await stepPicture(page);
});

test(`chart settings Trading #6 turns off Show alerts, then on: the alert's line goes and the alert stays in the alerts panel; kept after a reload; on again, the line at the alert's price`, async ({
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await openDesk();
  const line = page.getByTestId('chart-alert-line');
  await expect(line).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(async () => sameDecimal(await line.getAttribute('data-price'), ALERT)).toBe(true);
  await set('chart-display', [['alertLevels', false]]);
  await expect(line).toHaveCount(0);
  await page.reload();
  await openDesk();
  await kept('chart-display', [['alertLevels', false]]);
  await expect(line).toHaveCount(0);
  await page.getByTestId('perps-alerts-bell').click();
  const listed = page.getByTestId('perps-alerts').getByTestId('perps-alert-row').filter({ hasText: SYMBOL });
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(ALERT);
  await page.keyboard.press('Escape');
  await set('chart-display', [['alertLevels', true]]);
  await expect(line).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(async () => sameDecimal(await line.getAttribute('data-price'), ALERT)).toBe(true);
  await expect(line).toBeInViewport();
  await stepPicture(page);
});
