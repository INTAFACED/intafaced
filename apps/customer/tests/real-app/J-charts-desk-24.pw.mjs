// World: gates, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, api, journeyState } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { MINUTE, minuteStart } from './clock.mjs';
import { connectWhenAsked } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { doorOk, testDeposit, testVenue, venueForThisFile, venueInfo, venueRecord, venueRunState, walletDoorAct } from './venue.mjs';

// J-charts-desk-24 "I arrange the futures desk from a gallery of panels, use its ready-made layouts, and find them on
// another device", in the running app (docs/roadmap/journeys.json), on the futures desk (/trade/futures) under the
// launch money model: the person's position, closed trade and resting order are on their own venue account on the
// stack's TEST venue simulator (this file's own, `venueForThisFile`), and nothing here moves money in our ledger. One
// test per step, titled "J-charts-desk-24 #<n>", run in order in one browser ("device A") on one TEST account; #7 signs
// in on a second browser ("device B"). The Starts line is made at the start of #1, through our door and signed by the
// person's TEST wallet as the desk signs: two TEST trades on BTC-PERP each opened and closed, a TEST long of 0.01 BTC-PERP
// open, and a TEST buy resting at 50,000, far under the venue's book so it never fills. Every figure checked is read
// from the TEST venue or our services, never typed from the page.
//
// The desk's words for the journey's panels: "depth" is the Ladder panel, "orders" the Open orders panel, and the
// scanner's "Biggest gainers" key orders by the biggest 24 h rise first.
const J = 'J-charts-desk-24';
const PERP = 'BTC-PERP';
/** The desk with no market in its address, so each layout opens on the market it keeps. */
const DESK = '/trade/futures';
const SIZE = '0.01';
const RESTING = '50000';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const VIEW = { width: 1600, height: 1000 };

test.describe.configure({ mode: 'serial' });
venueForThisFile(test);

/** Device A: one page the whole journey, as one person keeps one browser open. */
let page;
/** #5 sets a published price 24 hours ago on these perpetuals; they publish none again after the file. */
const DAY_OPENS = ['BTC-PERP', 'ETH-PERP', 'XAU-PERP'];
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ viewport: VIEW });
  page = await context.newPage();
});
test.afterAll(async () => {
  await page?.context().close();
  const s = run.read();
  if (s.walletKey)
    await testVenue('/test/account-switches', { owner: privateKeyToAccount(s.walletKey).address.toLowerCase(), down: false }).catch(
      () => undefined,
    );
  for (const symbol of DAY_OPENS) await testVenue('/test/day-open', { symbol }).catch(() => undefined);
});

const state = () => venueRunState(run, J);

// ── the desk ──

const layouts = (p = page) => p.getByTestId('perps-layouts');
const tab = (name, p = page) => layouts(p).getByRole('button', { name, exact: true });
/** The layouts' names, as their tabs read (each tab's menu key is an icon, with no text). */
const layoutNames = async (p = page) => (await layouts(p).getByRole('button').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
/** The market a panel is on: its head's search field holds the symbol. */
const marketOf = (testId, p = page) => p.getByTestId(testId).getByRole('combobox', { name: 'Search markets', exact: true });
/** A panel's drawn box, rounded to the pixel. */
async function boxOf(testId, p = page) {
  const box = await p.getByTestId(testId).boundingBox();
  expect(box, `${testId} is drawn`).toBeTruthy();
  return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
}

/** The box of a panel that has stopped sliding: two reads in a row agree. */
async function settledBox(testId, message) {
  let box = null;
  await expect
    .poll(
      async () => {
        const now = await boxOf(testId);
        const settled = box !== null && JSON.stringify(now) === JSON.stringify(box);
        box = now;
        return settled;
      },
      { message, intervals: [250, 250, 500, 1000] },
    )
    .toBe(true);
  return box;
}
/** The next layout save to the account answered, so a reload or another device reads what this one wrote. */
const nextSave = (p = page) =>
  p.waitForResponse((res) => /preferences\.set/.test(res.url()) && res.request().method() === 'POST' && res.ok(), { timeout: 20_000 });
async function pickLayout(name, p = page) {
  await tab(name, p).click();
  await expect(tab(name, p)).toHaveAttribute('aria-current', 'true');
}
/** The positions panel's Open orders tab: the venue's resting orders on this account. */
async function openOrdersTab() {
  const blotter = page.getByTestId('perps-blotter');
  await blotter.getByRole('group', { name: 'Positions', exact: true }).getByRole('button', { name: 'Open orders', exact: true }).click();
  return blotter.getByTestId('venue-open-orders');
}
const restingRow = (orders, id) => orders.locator(`a[href="/trade/orders/${id}"]`);

// ── the TEST venue's own record ──

const since = () => new Date(Date.now() - 86_400_000).toISOString();
const positionOf = async (owner) => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === PERP) ?? null;
const restingOf = async (owner) =>
  (await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === PERP && !o.reduceOnly && o.side === 'buy');

/** A venue decimal as the desk's figures write it at two places (shared/money.ts displayAmount), grouped by thousands. */
function twoPlaces(value) {
  const [whole = '0', fraction = ''] = String(value).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (/[1-9]/.test(fraction.slice(2))) return `${grouped}.${fraction}`;
  return `${grouped}.${fraction.slice(0, 2).padEnd(2, '0')}`;
}
/** A shown figure as a number ("1,234.50 USDC", "−3.20", "+0.47"); NaN when it shows none. */
const number = (text) => {
  const plain = String(text)
    .replace(/−/g, '-')
    .replace(/[,+\s]|USDC|%/g, '');
  return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
};

/**
 * Made at the start of #1 (never a beforeAll: a restarted worker would replace the account the later steps act as): a
 * verified account and this run's TEST wallet key, TEST USDC on its venue account by the TEST deposit control, and,
 * through our door and signed by that key: our TEST builder fee approved, 5x isolated on BTC-PERP, two longs of 0.01
 * each opened and closed (the closed trades), a long of 0.01 opened again (the open position) and a buy of 0.01 resting at 50,000.
 */
async function startsLine(browser) {
  const setup = await browser.newPage();
  let account;
  try {
    account = await signUp(setup, 'jcd24');
    await verify(setup, account);
  } finally {
    await setup.close();
  }
  const walletKey = testWalletKey();
  const key = privateKeyToAccount(walletKey);
  const owner = key.address.toLowerCase();
  const perp = (await testVenue('/markets', {})).body.value.find((m) => m.symbol === PERP);
  expect(perp?.mark, 'the TEST venue publishes a mark for BTC-PERP').toMatchObject({ known: true });
  const mark = perp.mark.value;
  expect(await testDeposit(owner, 'USDC', '5000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  const session = await api(account);
  const status = doorOk(await session.get('/api/v1/venue/status'));
  expect(status.builder, 'the TEST stack publishes our TEST builder fee').toBeTruthy();
  const draft = randomBytes(4).toString('hex');
  const act = (intent, actionKey = null) => walletDoorAct(session, key, { intent, actionKey });
  await act(
    { kind: 'approve_builder_fee', builder: status.builder.address, maxFeeBps: status.builder.feeBps },
    `builder-approval:${owner}:${status.builder.address}:${status.builder.feeBps}:${draft}`,
  );
  await act({ kind: 'update_leverage', symbol: PERP, leverageBps: 50_000, marginMode: 'isolated' }, `leverage:${owner}:btc:5x:${draft}`);
  const worst = (side) => String(Math.round(Number(mark) * (side === 'buy' ? 1.01 : 0.99)));
  const order = (side, over = {}) => ({
    kind: 'place_order',
    symbol: PERP,
    side,
    type: 'market',
    amount: SIZE,
    price: worst(side),
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: `order:${owner}:jcd24:${randomBytes(4).toString('hex')}`,
    builderFee: null,
    ...over,
  });
  // Two closed trades, each opened and closed in full.
  for (let n = 0; n < 2; n += 1) {
    expect((await act(order('buy'))).outcome.order?.status).toBe('filled');
    expect((await act(order('sell', { reduceOnly: true }))).outcome.order?.status).toBe('filled');
    expect(await positionOf(owner), 'the trade is closed on the venue').toBeFalsy();
  }
  expect((await act(order('buy'))).outcome.order?.status).toBe('filled');
  const rest = await act(order('buy', { type: 'limit', price: RESTING, timeInForce: 'GTC' }));
  expect(rest.outcome.order?.status).toBe('open');
  const [resting] = await restingOf(owner);
  expect(resting?.venueClientOrderId, 'the buy rests on the venue with its client id').toBeTruthy();
  run.reset({ account, walletKey, resting: resting.venueClientOrderId });
}

test(`${J} #1 opens Trade, then Futures, and presses Add panel: a gallery of the desk's panels`, async ({ browser, stepPicture }) => {
  test.setTimeout(300_000);
  await startsLine(browser);
  const s = state();
  const { chainId } = await venueInfo();
  await installTestWallet(page, { chainId, privateKey: s.walletKey });
  await signIn(page, s.account);
  // Trade, then Pro Desk: the top bar's one Trade key opens the list of markets, whose Pro Desk door opens the futures desk.
  await page.goto('/home');
  await page.getByRole('banner').getByRole('link', { name: 'Trade', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/trade');
  await page.getByRole('link', { name: 'Pro Desk', exact: true }).click();
  await expect(page).toHaveURL(/\/trade\/futures/);
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  // This exercise adds a ladder to Trade and checks it there on device B. Summit already has one.
  await expect(tab('Summit')).toHaveAttribute('aria-current', 'true');
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-trade').click();
  await expect(tab('Trade')).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Add panel', exact: true }).click();
  const gallery = page.getByRole('dialog', { name: 'Add panel', exact: true });
  await expect(gallery).toBeVisible();
  // chart, order, positions, orders, markets, depth, trades and account, each a card by its name. A card for a panel the
  // desk already shows, or has no room for, adds its state after the name (PanelGallery.tsx: "On the desk", "No room").
  for (const [type, name] of [
    ['chart', 'Chart'],
    ['order-entry', 'Order'],
    ['positions', 'Positions and orders'],
    ['orders', 'Open orders'],
    ['watchlist', 'Markets'],
    ['depth', 'Ladder'],
    ['tape', 'Trades'],
    ['account', 'Account'],
  ])
    await expect(gallery.getByTestId(`perps-gallery-${type}`)).toHaveAccessibleName(new RegExp(`^${name}( (On the desk|No room))?$`));
  await stepPicture(page);
});

test(`${J} #2 adds the depth panel, moves and resizes it, then reloads: it is where they left it, at the same size`, async ({
  stepPicture,
}) => {
  // The gallery #1 opened is still open on this page.
  const gallery = page.getByRole('dialog', { name: 'Add panel', exact: true });
  await expect(gallery).toBeVisible();
  await gallery.getByTestId('perps-gallery-depth').click();
  const depth = page.getByTestId('perps-depth');
  await expect(depth.getByTestId('perps-book-row').first()).toBeVisible({ timeout: 30_000 });
  const added = await settledBox('perps-depth', 'the ladder stands where it was added');

  // Moved: dragged by its head (its link chip, on no key or field) to the start side of the chart, where it docks.
  const grip = await depth.getByRole('img', { name: /^Link group \d+, on / }).boundingBox();
  const chart = await page.getByTestId('perps-chart').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(chart.x + 30, chart.y + chart.height / 2, { steps: 8 });
  await page.mouse.up();
  // The desk slides the panels to their new places after the drop.
  await expect
    .poll(
      async () => {
        const [ladder, beside] = [await boxOf('perps-depth'), await boxOf('perps-chart')];
        return JSON.stringify(ladder) !== JSON.stringify(added) && ladder.x + ladder.width <= beside.x + 1;
      },
      { message: 'the ladder left its first place and sits at the chart’s start' },
    )
    .toBe(true);
  const moved = await settledBox('perps-depth', 'the ladder settles where it was dropped');
  expect(moved).not.toEqual(added);

  // Resized: the border between it and the chart, moved two grid steps with the keyboard. Below the ladder stand the
  // positions, and below the chart the recent orders: one border moves both columns and is named by the last panel
  // before it and the first one after it.
  const border = page.getByRole('separator', { name: 'Resize Positions and orders and Chart', exact: true });
  await border.focus();
  const saved = nextSave();
  await border.press('ArrowRight');
  await border.press('ArrowRight');
  // Each step redraws the desk: the size it ends on is the one two reads in a row agree on.
  const sized = await settledBox('perps-depth', 'the ladder settles at its new size');
  expect(sized.width, 'the ladder is wider').toBeGreaterThan(moved.width);
  await saved;
  // The account holds the arrangement before the reload reads it: its saved ladder, once two reads in a row agree (each
  // step may save again).
  const savedLadder = async () =>
    JSON.stringify(
      ((await ownLayouts(state().account)).value?.perps?.layouts ?? []).flatMap((l) => l.desk.panels.filter((p) => p.type === 'depth')),
    );
  let held = null;
  await expect
    .poll(
      async () => {
        const now = await savedLadder();
        const settled = now === held && now !== '[]';
        held = now;
        return settled;
      },
      { message: 'the account holds the ladder', intervals: [1000, 1000, 2000] },
    )
    .toBe(true);

  await page.reload();
  await expect(depth.getByTestId('perps-book-row').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => boxOf('perps-depth'), { message: 'the ladder after the reload' }).toEqual(sized);
  await stepPicture(page);
});

test(`${J} #3 removes the order panel, then adds it back from the gallery: the resting order stays listed; the order panel returns on the same market`, async ({
  stepPicture,
}) => {
  const s = state();
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).toBeVisible();
  const market = await marketOf('perps-ticket').inputValue();
  expect(market).toBe(PERP);
  const orders = await openOrdersTab();
  await expect(restingRow(orders, s.resting)).toBeVisible({ timeout: 30_000 });

  await ticket.getByRole('button', { name: 'Panel menu', exact: true }).click();
  await page.getByTestId('perps-ticket-remove').click();
  await expect(ticket).toHaveCount(0);
  await expect(restingRow(orders, s.resting), 'the resting order is listed with no order panel').toBeVisible();

  await page.getByRole('button', { name: 'Add panel', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add panel', exact: true }).getByTestId('perps-gallery-order-entry').click();
  await expect(ticket).toBeVisible();
  await expect(marketOf('perps-ticket')).toHaveValue(market);
  await expect(restingRow(orders, s.resting), 'the resting order is listed once the order panel is back').toBeVisible();
  // And on the venue: never cancelled.
  expect((await restingOf(s.owner)).map((o) => o.venueClientOrderId)).toEqual([s.resting]);
  await stepPicture(page);
});

test(`${J} #4 picks the P&L layout and the month range: the account's value over the month, the open position with its P&L and the closed trades; a value the venue did not send reads as missing, never zero`, async ({
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const s = state();
  await pickLayout('P&L');
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  const pnl = page.getByTestId('perps-pnl');
  await pnl.getByRole('button', { name: 'One month', exact: true }).click();
  await expect(pnl.getByRole('button', { name: 'One month', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // The value over the month: the venue's own series, drawn, and its value now as the venue counts it.
  const history = (await venueRecord(s.owner, '/account-history', { range: 'month' })).value;
  expect(history.accountValue.known).toBe(true);
  expect(history.accountValue.value.length).toBeGreaterThan(1);
  await expect(pnl.getByRole('img', { name: 'Account value over One month', exact: true })).toBeVisible();
  // Each drawn point is the venue's: the chart's keys read every point in turn (Home, then the right arrow), each its
  // time and its value at two places. The venue's series is its value at each fill, then its value now, stamped at the
  // moment of the read (venue-sim simulator.ts accountHistory): the fill points match one for one, and the line ends on
  // one point after them, the page's own read of "now", with a figure.
  const line = pnl.locator('figure').filter({ has: page.getByRole('img', { name: 'Account value over One month', exact: true }) });
  const plot = line.getByRole('group', { name: 'Use the arrow keys to read each point', exact: true });
  const readout = line.getByRole('status');
  const atFills = (await venueRecord(s.owner, '/account-history', { range: 'month' })).value.accountValue.value.slice(0, -1);
  expect(atFills.length, 'the month holds the Starts line fills').toBeGreaterThan(0);
  const readAt = async () => Date.parse(await readout.getAttribute('data-at'));
  await plot.focus();
  for (const [i, point] of atFills.entries()) {
    await plot.press(i === 0 ? 'Home' : 'ArrowRight');
    await expect.poll(readAt, { message: `month point ${i}` }).toBe(Date.parse(point.at));
    await expect(readout, `month point ${i}`).toHaveText(new RegExp(`^${twoPlaces(point.value).replace(/[.]/g, '\\.')} USDC at `));
  }
  await plot.press('ArrowRight');
  const now = await readAt();
  expect(now, 'the value now comes after the last fill').toBeGreaterThan(Date.parse(atFills.at(-1).at));
  expect(now).toBeLessThanOrEqual(Date.now());
  // A figure as the desk writes it: two places, more where the venue's value has them (twoPlaces).
  await expect(readout).toHaveText(/^\d{1,3}(,\d{3})*\.\d{2,} USDC at /);
  // The desk reads the series again every few seconds, so the value now moves on: End lands on it, never back on a fill.
  await plot.press('End');
  await expect.poll(readAt, { message: "the value now is the line's last point" }).toBeGreaterThanOrEqual(now);
  // Leaving the chart clears its readout, so the step's picture shows the line itself.
  await plot.blur();
  await expect(plot).not.toBeFocused();
  await expect
    .poll(async () => {
      const equity = (await venueRecord(s.owner, '/account-summary')).value.equity;
      return (await pnl.getByTestId('perps-pnl-value').innerText()).trim() === `${twoPlaces(equity)} USDC`;
    })
    .toBe(true);

  // The open position with its P&L, as the venue reports it.
  const position = await positionOf(s.owner);
  expect(position?.size).toBeTruthy();
  const row = page.getByTestId('perps-blotter').getByTestId('venue-positions').locator(`tr[data-symbol="${PERP}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => {
      const venue = Number((await positionOf(s.owner)).unrealisedPnl);
      return Math.abs(number(await row.locator('[data-cell="unrealised"]').innerText()) - venue) < 0.01;
    })
    .toBe(true);

  // The closed trades: the two closed in the Starts line, each net result the venue's realised result less the fees of
  // its opening and closing fills.
  const fills = (await venueRecord(s.owner, '/fills', { since: since() })).value
    .filter((f) => f.symbol === PERP)
    .sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
  const netOf = (pair) => pair.reduce((sum, f) => sum + Number(f.realisedPnl ?? '0') - Number(f.venueFee) - Number(f.builderFee ?? '0'), 0);
  const nets = [netOf(fills.slice(0, 2)), netOf(fills.slice(2, 4))];
  const trades = page.getByTestId('perps-closed-trades').getByTestId('perps-closed-trade');
  await expect(trades).toHaveCount(2, { timeout: 30_000 });
  await expect
    .poll(async () => {
      // Newest first.
      const shown = (await trades.locator('[data-cell="net"]').allInnerTexts()).map(number).reverse();
      return shown.length === 2 && shown.every((v, i) => Math.abs(v - nets[i]) < 0.01);
    })
    .toBe(true);
  await stepPicture(page);

  // The venue sends no value (its TEST switch takes this account's reads away): each figure reads missing, never 0.
  const down = await testVenue('/test/account-switches', { owner: s.owner, down: true });
  expect(down.status, JSON.stringify(down.body)).toBe(200);
  try {
    await page.reload();
    await pickLayout('P&L');
    await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
    await expect(pnl.getByTestId('perps-pnl-value')).toHaveText('—', { timeout: 30_000 });
    await expect(pnl.getByTestId('perps-pnl-change')).toHaveText('—');
    await expect(pnl.getByText('Not read.', { exact: true })).toHaveCount(2);
  } finally {
    expect((await testVenue('/test/account-switches', { owner: s.owner, down: false })).status).toBe(200);
  }
  await page.reload();
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  await expect(pnl.getByTestId('perps-pnl-value')).not.toHaveText('—', { timeout: 30_000 });
});

test(`${J} #5 picks the Scanner layout, presses Biggest gainers and chooses a row: perpetual markets, biggest rise first, a market with no figure last; the chart and the order panel switch to the chosen market`, async ({
  stepPicture,
}) => {
  test.setTimeout(180_000);
  // TEST: the venue publishes a price 24 hours ago on three perpetuals (BTC-PERP, ETH-PERP, XAU-PERP); every other
  // perpetual publishes none, so it has no 24 h figure.
  const listed = (await testVenue('/markets', {})).body.value;
  const perps = listed.filter((m) => m.kind === 'perpetual');
  const markOf = (symbol) => {
    const { mark } = perps.find((m) => m.symbol === symbol);
    expect(mark, `the TEST venue publishes a mark for ${symbol}`).toMatchObject({ known: true });
    return Number(mark.value);
  };
  for (const [symbol, ratio] of [
    ['BTC-PERP', 0.95],
    ['ETH-PERP', 1.04],
    ['XAU-PERP', 0.9],
  ]) {
    const set = await testVenue('/test/day-open', { symbol, price: String(Math.round(markOf(symbol) * ratio)) });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
  }
  await pickLayout('Scanner');
  const scanner = page.getByTestId('perps-scanner');
  await scanner.getByRole('group', { name: 'Scan for', exact: true }).getByRole('button', { name: 'Biggest gainers', exact: true }).click();

  // The venue's own figures, through our public door: rises first, biggest first, then every market with none.
  const tickers = async () => {
    const res = await fetch(`${EDGE}/api/v1/venue/tickers`);
    expect(res.status).toBe(200);
    return (await res.json()).value;
  };
  const read = await tickers();
  const withFigure = perps
    .filter((m) => read[m.symbol]?.changePct != null)
    .sort((a, b) => Number(read[b.symbol].changePct) - Number(read[a.symbol].changePct))
    .map((m) => m.symbol);
  const without = perps.filter((m) => read[m.symbol]?.changePct == null).map((m) => m.symbol);
  expect(withFigure).toHaveLength(3);
  expect(without.length).toBeGreaterThan(0);
  const rows = scanner.getByTestId('perps-scan').locator('tbody tr[data-symbol]');
  // The desk reads the venue's prices every 30 s (data/venue-market-states.ts), so the figures set above reach it on
  // its next read: wait for that read, then hold the order to the venue's own figures.
  await expect
    .poll(async () => (await rows.evaluateAll((trs) => trs.map((tr) => tr.dataset.symbol))).slice(0, withFigure.length), {
      timeout: 75_000,
    })
    .toEqual(withFigure);
  const order = await rows.evaluateAll((trs) => trs.map((tr) => tr.dataset.symbol));
  expect(order, 'perpetual markets only, each once').toHaveLength(perps.length);
  expect(order.slice(0, withFigure.length), 'biggest rise first').toEqual(withFigure);
  expect(new Set(order.slice(withFigure.length)), 'the markets with no figure last').toEqual(new Set(without));
  for (const symbol of without) await expect(rows.and(page.locator(`[data-symbol="${symbol}"]`))).toContainText('—');
  // Each riser's shown 24 h figure is the venue's own change, as a percent at two places.
  const shownChange = await scanner.getByTestId('perps-scan').evaluate((table, symbols) => {
    const at = [...table.querySelectorAll('thead th')].findIndex((th) => th.textContent?.trim().startsWith('24h'));
    return symbols.map((symbol) => table.querySelector(`tbody tr[data-symbol="${symbol}"]`)?.children[at]?.textContent ?? '');
  }, withFigure);
  withFigure.forEach((symbol, i) =>
    expect(Math.abs(number(shownChange[i]) - Number(read[symbol].changePct) * 100), `${symbol}'s 24 h figure`).toBeLessThan(0.006),
  );

  // A row chosen: the biggest riser. The chart and the order panel move to it.
  const chosen = withFigure[0];
  // TEST: the chosen market's trades on the venue, so its chart draws candles once it moves there (the simulator keeps
  // prints only from trades, and nobody trades this market on it): a print a minute for five hours, climbing from its
  // price 24 hours ago towards its mark. The 24 h figures read above are mark against that price, so these change none.
  const mark = markOf(chosen);
  const open = Number(read[chosen].changePct) > -1 ? mark / (1 + Number(read[chosen].changePct)) : mark;
  const nowMin = minuteStart(Date.now());
  const entries = Array.from({ length: 300 }, (_, i) => ({
    tradedAt: new Date(nowMin - (305 - i) * MINUTE).toISOString(),
    price: (open + ((mark - open) * i) / 299 + mark * 0.004 * Math.sin(i / 9)).toFixed(1),
    amount: '0.1',
    takerSide: i % 2 ? 'buy' : 'sell',
  }));
  const seeded = await testVenue('/test/seed-prints', { symbol: chosen, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
  await rows
    .and(page.locator(`[data-symbol="${chosen}"]`))
    .getByRole('button', { name: /: show it on this desk$/ })
    .click();
  await expect(marketOf('perps-chart')).toHaveValue(chosen);
  await expect(marketOf('perps-ticket')).toHaveValue(chosen);
  await expect(page).toHaveURL(new RegExp(`symbol=${chosen}`));
  // The chart draws the chosen market's candles, not an empty plot.
  await expect(page.getByTestId('perps-chart').getByTestId('pc-host')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('perps-chart').getByText('No trades in this period', { exact: true })).toHaveCount(0);
  run.write({ scannerMarket: chosen });
  await stepPicture(page);
});

/** The stack's one TEST live option contract (tooling/scripts/seed-options-test-listing.mjs `TEST_LIVE_OPTION_LISTING`). */
const LIVE_CONTRACT = 'TESTBTC75000C/USDC';
/** A paper contract the stack lists beside it (`TEST_OPTION_LISTINGS`). */
const PAPER_CONTRACT = 'TESTBTC65000C/USDC';

test(`${J} #6 picks the Options layout: the chain, the payoff and the chart, every illustrative paper contract figure marked DEMO (no visible TEST text); a live contract is disabled with its reason`, async ({
  stepPicture,
}) => {
  // The stack lists TEST paper contracts and one TEST live one. The owner's settlement values are blank, so svc-trade
  // refuses any order on the live one; the desk must show it disabled, with the reason, as a person would meet it.
  const s = state();
  const listed = (await (await api(s.account)).get('/api/v1/markets?limit=500')).body.filter((m) => m.option);
  expect(
    listed.find((m) => m.symbol === LIVE_CONTRACT),
    'the stack lists its TEST live contract',
  ).toMatchObject({ paper: false });
  expect(listed.find((m) => m.symbol === PAPER_CONTRACT)).toMatchObject({ paper: true });
  const paper = new Map(listed.map((m) => [m.symbol, m.paper]));

  await pickLayout('Options');
  const chain = page.getByTestId('perps-option-chain');
  await expect(page.getByTestId('perps-chart')).toBeVisible();
  const contracts = chain.getByRole('row').filter({ has: page.getByRole('button', { name: /^Order ticket for / }) });
  const liveRow = contracts.and(page.locator(`[data-symbol="${LIVE_CONTRACT}"]`));
  await expect(liveRow).toBeVisible({ timeout: 30_000 });
  // Every illustrative paper contract figure marked DEMO: each figure a paper row shows (its strike, its quote figures
  // and its price key) carries DEMO, and a figure it lacks reads as missing. No TEST label anywhere on the layout; each
  // contract's terms say whether it is Paper or Live.
  const count = await contracts.count();
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i += 1) {
    const row = contracts.nth(i);
    const symbol = await row.getAttribute('data-symbol');
    expect(paper.has(symbol), `${symbol} is one of the stack's option contracts`).toBe(true);
    if (paper.get(symbol)) {
      // A stale quote's as-of time is a clock, not a figure: read each cell without it.
      const cells = await row.getByRole('cell').evaluateAll((els) =>
        els.map((el) => {
          const c = el.cloneNode(true);
          c.querySelectorAll('time').forEach((t) => t.remove());
          return c.textContent ?? '';
        }),
      );
      const figures = cells.map((c) => c.trim()).filter((c) => /\d/.test(c));
      expect(figures.length, `${symbol} shows figures`).toBeGreaterThan(0);
      for (const f of figures) expect(f, `${symbol}'s figure is marked DEMO`).toMatch(/\bDEMO\b/);
    }
    await row.getByRole('button', { name: /^Terms of / }).click();
    const terms = chain.getByRole('row').filter({ hasText: symbol });
    await expect(terms).not.toContainText(/\bTEST\b/);
    await expect(terms).toContainText(paper.get(symbol) ? 'Paper' : 'Live');
    await row.getByRole('button', { name: /^Terms of / }).click();
  }
  // The live contract: its ticket says Live, names why it takes no order, and its order key is disabled.
  await liveRow.getByRole('button', { name: /^Order ticket for / }).click();
  const ticket = page.getByTestId('perps-option-ticket');
  await expect(ticket).toBeVisible();
  await expect(ticket.getByText('Live', { exact: true })).toBeVisible();
  await expect(
    ticket.getByText('Live option orders are unavailable until settlement rules are published. Only practice contracts can take orders.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(ticket.getByRole('button', { name: 'Review order', exact: true })).toBeDisabled();
  // The ticket is read for TEST text while it is open: a press outside it (the chain's view keys below) closes it, so it
  // is not on the layout at the step's end.
  await expect(ticket, 'no visible TEST label on the live ticket').not.toContainText(/\bTEST\b/);
  await ticket.getByRole('button', { name: 'Close the option ticket', exact: true }).click();
  // A paper contract picked opens its ticket, on paper and open to an order, and the chain's Simulated returns view draws its payoff.
  await contracts
    .and(page.locator(`[data-symbol="${PAPER_CONTRACT}"]`))
    .getByRole('button', { name: /^Order ticket for / })
    .click();
  await expect(ticket).toBeVisible();
  await expect(ticket).toContainText('Paper');
  await expect(ticket).toContainText('DEMO');
  await expect(ticket.getByRole('button', { name: 'Review order', exact: true })).toBeEnabled();
  await expect(ticket, 'no visible TEST label on the paper ticket').not.toContainText(/\bTEST\b/);
  // The payoff is drawn from what the ticket holds: buy 2 contracts at 1,830 TEST each, on a 65,000 strike call of
  // contract size 1 (`TEST_OPTION_LISTINGS`).
  // A ticket opens on Buy: the payoff below is a bought call.
  await expect(ticket.getByRole('group', { name: 'Buy or sell', exact: true }).getByRole('button', { pressed: true })).toHaveText('Buy');
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('2');
  await ticket.getByLabel('Limit price', { exact: true }).fill('1830');
  await chain.getByRole('radiogroup', { name: 'Options chain view', exact: true }).getByText('Simulated returns', { exact: true }).click();
  await expect(chain.getByRole('radio', { name: 'Simulated returns', exact: true })).toBeChecked();
  // The payoff's own region holds its figures; its table's scroll box is a second region of the same name.
  const payoff = chain
    .getByRole('region', { name: 'Result at expiry', exact: true })
    .filter({ has: page.locator('[data-slot="key-value-row"]') });
  await expect(payoff).toBeVisible();
  const kv = (label) =>
    payoff
      .locator('[data-slot="key-value-row"]')
      .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
      .locator('dd');
  await expect(kv('Net price')).toHaveText(/^You pay 3,660(\.0+)? DEMO$/);
  await expect(kv('Best result')).toHaveText('Unlimited');
  await expect(kv('Worst result')).toHaveText(/^−3,660(\.0+)? DEMO$/);
  await expect(kv('Break-even')).toHaveText(/^66,830(\.0+)? DEMO$/);
  // Each price at expiry's result is (max(price − strike, 0) − premium) × size × contract size, every figure DEMO.
  const rows = payoff.getByRole('table', { name: 'Result at expiry', exact: true }).locator('tbody tr');
  await expect(rows).toHaveCount(3);
  const figureOf = (text) =>
    text
      .replace(/DEMO|[,+\s]/g, '')
      .replace('−', '-')
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '');
  const expected = [
    ['32500', '-3660', 'Loss'],
    ['65000', '-3660', 'Loss'],
    ['97500', '61340', 'Profit'],
  ];
  for (const [i, [spot, result, word]] of expected.entries()) {
    const cells = rows.nth(i).getByRole('cell');
    await expect(cells).toHaveCount(3);
    const [spotText, resultText, wordText] = await cells.allInnerTexts();
    expect(spotText).toContain('DEMO');
    expect(resultText).toContain('DEMO');
    expect([figureOf(spotText), figureOf(resultText), wordText.trim()], `payoff row ${i + 1}`).toEqual([spot, result, word]);
  }
  // The chart follows the picked contract: the chart panel turns into that contract's own chart, named by its strike and
  // kind, with its quote, the stack's TEST bid and ask on it (`TEST_OPTION_LISTINGS`: 1,830 and 1,890).
  const contractChart = page.getByTestId('perps-chart').getByTestId('perps-contract-chart');
  await expect(contractChart).toBeVisible();
  await expect(contractChart.getByRole('heading', { level: 2 })).toHaveText(/^BTC .*\b65,000 Call$/);
  await expect(contractChart.getByTestId('perps-contract-quote')).toHaveText('Bid 1,830 DEMO · Ask 1,890 DEMO');
  // No visible TEST text on the layout's chain, payoff and chart: illustrative figures read DEMO alone. The ticket was
  // read while open; pressing Simulated returns, outside it, closed it.
  for (const panel of [chain, page.getByTestId('perps-chart')]) await expect(panel, 'no visible TEST label').not.toContainText(/\bTEST\b/);
  await stepPicture(page);
});

/** The account's saved desk layouts, read as the person through our door. */
async function ownLayouts(who) {
  const client = await api(who);
  const input = encodeURIComponent(JSON.stringify({ namespace: 'trade.desk.layouts' }));
  const res = await client.get(`/api/identity/trpc/preferences.get?input=${input}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

test(`${J} #7 signs in on device B: the layouts saved on device A, each opening on its own market`, async ({ browser, stepPicture }) => {
  test.setTimeout(180_000);
  const s = state();
  expect(s.scannerMarket, '#5 chose a market on the Scanner layout').toBeTruthy();
  // Device A's layouts, by name, and the market each holds there: read from its order panel, which every layout has and
  // which is always on the desk's one market (the P&L layout has no chart).
  const names = await layoutNames();
  const onA = {};
  for (const name of ['Trade', 'P&L', 'Scanner', 'Options']) {
    await pickLayout(name);
    onA[name] = await marketOf('perps-ticket').inputValue();
  }
  expect(onA.Scanner).toBe(s.scannerMarket);
  await pickLayout('Trade');
  const ladderOnA = await boxOf('perps-depth');
  // The account holds what device A left: every layout, the Scanner layout on the market #5 chose, the ladder on Trade.
  await expect
    .poll(async () => {
      const kept = (await ownLayouts(s.account)).value?.perps?.layouts ?? [];
      const named = (name) => kept.find((l) => l.name === name);
      return (
        ['Trade', 'P&L', 'Scanner', 'Options'].every(named) &&
        JSON.stringify(named('Scanner').desk.links).includes(`"${onA.Scanner}"`) &&
        named('Trade').desk.panels.some((p) => p.type === 'depth')
      );
    })
    .toBe(true);

  const other = await browser.newContext({ baseURL: ORIGIN, viewport: VIEW });
  try {
    const b = await other.newPage();
    await signIn(b, s.account);
    await b.goto(DESK);
    await expect(layouts(b)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => layoutNames(b)).toEqual(names);
    for (const name of ['Trade', 'P&L', 'Scanner', 'Options']) {
      await pickLayout(name, b);
      await expect(marketOf('perps-ticket', b), `${name} opens on ${onA[name]}`).toHaveValue(onA[name]);
    }
    await pickLayout('Trade', b);
    await expect.poll(() => boxOf('perps-depth', b), { message: 'the ladder as device A left it' }).toEqual(ladderOnA);
    await pickLayout('Scanner', b);
    await stepPicture(b);
  } finally {
    await other.close();
  }
});
