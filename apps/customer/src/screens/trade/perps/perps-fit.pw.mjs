// The perp desk's docked frame at a 1440x900 computer with a position open: the chart panel shows the whole
// plot, its candles and its time axis, beside the positions panel, with nothing scrolled. The demo world's seeded trader
// holds a BTC-PERP long and a resting order, so the risk totals, the flatten hold and the position lines are all drawn.
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage, startDemoNode } from '../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../tests/demo-world/index.mjs';
import { testChain } from '../options/fixtures.ts';

/** The least plot height that still reads as a chart: the kit's short canvas (templates.css, .lt-canvas-short, 12rem). */
const LEAST_PLOT = 12 * 16;

let node;
test.beforeAll(async () => {
  node = await startDemoNode();
});
test.afterAll(async () => {
  await node?.close();
});

test('desk at 1440x900: the whole chart plot and its time axis show beside the positions panel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  // A position is open: its row is in the positions panel.
  await expect(page.getByTestId('perps-blotter').getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeVisible();
  // From the top of the page, as the desk opens.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  });

  const fit = await chart.evaluate((panel) => {
    const body = panel.querySelector('.pd-panel-body');
    const host = panel.querySelector('[data-testid="pc-host"]');
    const blotter = document.querySelector('[data-testid="perps-blotter"]');
    const b = body.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    return {
      scrolled: body.scrollTop,
      bodyTop: b.top,
      bodyBottom: b.bottom,
      plotTop: h.top,
      plotBottom: h.bottom,
      plotHeight: h.height,
      plotEnd: h.right,
      blotterStart: blotter.getBoundingClientRect().left,
      windowBottom: innerHeight,
    };
  });
  // Nothing scrolled: the default desk as it opens.
  expect(fit.scrolled).toBe(0);
  // The plot (candles and time axis, which the engine draws inside its host) lies wholly inside the chart panel's
  // visible body, and beside the positions panel, never under it.
  expect(fit.plotTop).toBeGreaterThanOrEqual(fit.bodyTop);
  expect(fit.plotBottom, JSON.stringify(fit)).toBeLessThanOrEqual(fit.bodyBottom + 0.5);
  expect(fit.plotEnd).toBeLessThanOrEqual(fit.blotterStart);
  expect(fit.plotBottom).toBeLessThanOrEqual(fit.windowBottom);
  expect(fit.plotHeight).toBeGreaterThanOrEqual(LEAST_PLOT);
});

// Drawing on the perp desk's chart by hand: with Continuous draw on, two trend lines in two drags, the tool picked once.
// The chart holds still while a line is drawn, and once Escape has put the tool down a finger pans it.
test('desk at 1440x900: two trend lines are dragged in a row with the tool picked once, and touch pans with no tool on', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const page = await context.newPage();
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  await chart.getByTestId('perps-chart-drawings').click();
  const tools = chart.getByTestId('perps-drawing-tools');
  await tools.getByRole('button', { name: 'Continuous draw', exact: true }).click();
  await tools.getByRole('button', { name: 'Lines', exact: true }).click();
  const trend = tools.getByRole('button', { name: 'Trend line', exact: true });
  await trend.click();

  const box = await plot.boundingBox();
  const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
  /** Each drawing's first painted line, in the chart's own pixels: where it moves, the chart moved. */
  const lines = () => plot.evaluate((el) => el.readDrawnLines().map((d) => d.lines[0].map(Math.round)));
  const mouseDrag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
  };
  await mouseDrag(at(0.15, 0.3), at(0.3, 0.45));
  await expect(tools.locator('[data-drawing-id][data-kind="trend"]')).toHaveCount(1);
  const [first] = await lines();
  await mouseDrag(at(0.35, 0.6), at(0.5, 0.4));
  await expect(tools.locator('[data-drawing-id][data-kind="trend"]')).toHaveCount(2);
  await expect(trend).toHaveAttribute('aria-pressed', 'true');
  // Each line runs from the press to the release, to the nearest bar, and the second drag moved nothing.
  const drawn = await lines();
  expect(drawn[0]).toEqual(first);
  const bar = box.width / 20;
  for (const [line, from, to] of [
    [drawn[0], at(0.15, 0.3), at(0.3, 0.45)],
    [drawn[1], at(0.35, 0.6), at(0.5, 0.4)],
  ]) {
    expect(Math.abs(line[0] + box.x - from.x)).toBeLessThan(bar);
    expect(Math.abs(line[1] + box.y - from.y)).toBeLessThan(3);
    expect(Math.abs(line[2] + box.x - to.x)).toBeLessThan(bar);
    expect(Math.abs(line[3] + box.y - to.y)).toBeLessThan(3);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/two-trends-1440.png` });

  // No tool on: a finger drawn across the plot pans it, and draws nothing.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await chart.getByTestId('perps-chart-drawings').click();
  await expect(trend).toHaveAttribute('aria-pressed', 'false');
  const touch = await context.newCDPSession(page);
  const finger = (type, point) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  const [from, to] = [at(0.2, 0.8), at(0.4, 0.8)];
  await finger('touchStart', from);
  for (let i = 1; i <= 8; i += 1) await finger('touchMove', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y });
  await finger('touchEnd');
  await expect.poll(async () => (await lines())[0][0]).toBeGreaterThan(first[0] + 20);
  await expect(tools.locator('[data-drawing-id]')).toHaveCount(2);
  await context.close();
});

// The book column's order row and middle: Long, the size stepper and Short on one line inside
// the column, and the venue's last trade highlighted between the asks and the bids, the same print the tape shows first.
test('desk at 1440x900: the ladder keeps its size stepper between Long and Short on one row, and shows the last trade', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  // At this width the book starts closed, so the chart fills its panel; its key opens it.
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();
  const col = await column.boundingBox();
  const keys = [];
  for (const id of ['perps-book-long', 'perps-book-size', 'perps-book-short']) {
    const box = await column.getByTestId(id).boundingBox();
    expect(box, id).not.toBeNull();
    keys.push({ id, ...box });
  }
  const [long, size, short] = keys;
  // One row: each key's middle on the same line, in the order Long, the size, Short, none on another.
  for (const key of [size, short]) expect(Math.abs(key.y + key.height / 2 - (long.y + long.height / 2)), key.id).toBeLessThanOrEqual(2);
  expect(long.x + long.width).toBeLessThanOrEqual(size.x + 0.5);
  expect(size.x + size.width).toBeLessThanOrEqual(short.x + 0.5);
  // All inside the column, with the words of both keys whole.
  expect(long.x).toBeGreaterThanOrEqual(col.x - 0.5);
  expect(short.x + short.width).toBeLessThanOrEqual(col.x + col.width + 0.5);
  for (const id of ['perps-book-long', 'perps-book-short']) {
    const cut = await column.getByTestId(id).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(cut, `${id} cuts its word`).toBe(false);
  }
  const input = await column
    .getByTestId('perps-book-size')
    .locator('input')
    .evaluate((el) => ({ value: el.value, scroll: el.scrollWidth, client: el.clientWidth }));
  expect(input.scroll, `the size shows whole: ${JSON.stringify(input)}`).toBeLessThanOrEqual(input.client + 1);

  // The last trade sits between the best ask and the best bid, and it is the tape's newest print.
  const last = column.getByTestId('perps-book-last');
  await expect(last).toBeVisible();
  const lastText = (await last.textContent()).trim();
  const order = await column.evaluate((el) => {
    const mid = el.querySelector('[data-testid="perps-book-last"]');
    const asks = [...el.querySelectorAll('[data-testid="perps-book-row"][data-side="ask"]')];
    const bids = [...el.querySelectorAll('[data-testid="perps-book-row"][data-side="bid"]')];
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return { afterAsks: asks.every((a) => follows(a, mid)), beforeBids: bids.every((b) => follows(mid, b)) };
  });
  expect(order).toEqual({ afterAsks: true, beforeBids: true });
  await column.getByRole('tab', { name: 'Last trades' }).click();
  const newest = (await column.getByTestId('perps-tape-row').first().locator('td').first().textContent()).trim();
  expect(lastText).toBe(newest);
});

// Each of the presets, switched from its layout tab: every panel it names is drawn, inside the window, beside its
// neighbours with none on another's cells (where the order ticket waits below the window, its column scrolls to it), and a picture of it is kept for the review (PERPS_FIT_SHOTS, when set).
const PRESETS = [
  {
    tab: 'Trade',
    panels: ['perps-account', 'perps-markets', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket'],
    below: ['perps-ticket'],
  },
  { tab: 'Chart focus', panels: ['perps-chart', 'perps-blotter', 'perps-ticket'] },
  { tab: 'Two charts', panels: ['perps-chart', 'perps-chart-2', 'perps-blotter', 'perps-ticket'] },
  { tab: 'Scanner', panels: ['perps-asset', 'perps-scanner', 'perps-chart', 'perps-ticket'], below: ['perps-ticket'] },
  { tab: 'P&L', panels: ['perps-pnl', 'perps-closed-trades', 'perps-blotter', 'perps-ticket'] },
  {
    tab: 'Options',
    panels: ['perps-account', 'perps-markets', 'perps-chart', 'perps-option-chain', 'perps-orders', 'perps-blotter', 'perps-ticket'],
    below: ['perps-ticket'],
  },
];

/** The account's value and P&L over each range and its closed trades, which the demo world leaves out (TEST figures). */
async function publishAccount(page) {
  const at = (hours) => new Date(DEMO_NOW - hours * 3_600_000).toISOString();
  // Today's points from 00:00 UTC, the day the desk's day P&L counts from.
  const dayStart = Math.floor(DEMO_NOW / 86_400_000) * 86_400_000;
  const line = (values) => ({
    known: true,
    value: values.map((value, i) => ({ at: new Date(dayStart + i * 45 * 60_000).toISOString(), value })),
  });
  await page.route(/\/api\/v1\/venue\/account-history/, (route) =>
    route.fulfill({
      json: {
        venueId: 'test-venue',
        asOf: at(0),
        value: {
          range: new URL(route.request().url()).searchParams.get('range'),
          asset: 'USDC',
          accountValue: line(['17510.2', '17624.9', '17580.4', '17702.15', '17688.3', '17811.65']),
          pnl: line(['0', '114.7', '70.2', '191.95', '178.1', '301.45']),
        },
      },
    }),
  );
  const closed = [
    ['BTC-PERP', 'long', '212.4'],
    ['ETH-PERP', 'short', '-86.15'],
    ['BTC-PERP', 'short', null],
    ['ETH-PERP', 'long', '1175.2'],
  ].map(([symbol, side, netPnl], i) => ({
    tradeId: `t${i}`,
    symbol,
    side,
    openedAt: at(9 + i * 20),
    closedAt: at(4 + i * 20),
    storedAt: at(0),
    source: 'venue',
    entryPrice: '60000',
    exitPrice: '60100',
    size: '0.5',
    feeAsset: 'USDC',
    realisedPnl: netPnl,
    netPnl,
    venueFees: '0',
    builderFees: '0',
    funding: '0',
    fundingPayments: 0,
    plannedStop: null,
    plannedTarget: null,
    fills: [true, false].map((opening) => ({
      fillId: `f${i}${opening}`,
      filledAt: at(4 + i * 20),
      side: opening ? 'buy' : 'sell',
      price: '60000',
      amount: '0.5',
      venueFee: '0',
      builderFee: '0',
      feeAsset: 'USDC',
      opening,
      split: false,
    })),
    risk: null,
    rMultiple: null,
    rMissing: 'no_stop_when_opened',
    fillIds: [],
    excursion: { interval: '1m', complete: false, mae: null, mfe: null },
    disciplined: { exit: 'no_plan', exitPrice: null, netPnl: null },
    rules: { verdict: netPnl === null ? 'incomplete' : 'no_stop', netPnl, oneR: null, widenedStop: null, dailyLoss: null },
  }));
  const totals = { count: 4, netPnl: '1301.45', netUnknown: 1, disciplinedCount: 0 };
  const none = { actualNetPnlOfDisciplined: '0', disciplinedNetPnl: '0', rulesNetPnl: '0' };
  await page.route(/journal\.closedTrades/, (route) => {
    const data = {
      venue: { id: 'test-venue', name: 'TEST Venue', test: true },
      owner: '0x1',
      subAccount: null,
      since: at(2000),
      asOf: at(0),
      trades: closed,
      totals: { ...totals, ...none },
    };
    return route.fulfill({ json: { result: { data } } });
  });
}

test('desk at 1440x900: each preset draws its panels inside the window, none on another, every chart with a whole plot', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishAccount(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  for (const preset of PRESETS) {
    await layouts.getByRole('button', { name: preset.tab, exact: true }).click();
    await expect(layouts.getByRole('button', { name: preset.tab, exact: true })).toHaveAttribute('aria-current', 'true');
    const frame = page.getByTestId('perps-frame');
    const shown = await frame.locator('section.pd-panel').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(shown).toEqual(preset.panels);
    const boxes = [];
    for (const id of preset.panels) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box.width, id).toBeGreaterThan(100);
      expect(box.height, id).toBeGreaterThan(100);
      if (preset.below?.includes(id)) expect(box.y, id).toBeGreaterThanOrEqual(900 - 0.5);
      else expect(box.y + box.height, id).toBeLessThanOrEqual(900 + 0.5);
      expect(box.x + box.width, id).toBeLessThanOrEqual(1440 + 0.5);
      boxes.push({ id, ...box });
    }
    for (const a of boxes)
      for (const b of boxes) {
        if (a === b) continue;
        const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(across > 1 && down > 1, `${a.id} on ${b.id}`).toBe(false);
      }
    if (preset.tab === 'P&L') {
      // The whole account at a glance: both lines drawn inside their panel with nothing scrolled, every closed trade's
      // result seen, and the day's change equal to the panel's.
      const panel = await page.getByTestId('perps-pnl').boundingBox();
      for (const id of ['perps-pnl-value-line', 'perps-pnl-line']) {
        const line = await page.getByTestId(id).boundingBox();
        expect(line?.height ?? 0, id).toBeGreaterThan(100);
        expect(line.y + line.height, id).toBeLessThanOrEqual(panel.y + panel.height + 0.5);
      }
      await expect(page.getByTestId('perps-pnl-change')).toHaveText('+301.45 USDC');
      const trades = page.getByTestId('perps-closed-trades');
      const box = await trades.boundingBox();
      await expect(trades.locator('[data-cell="net"]')).toHaveText(['+212.40 USDC', '-86.15 USDC', 'Not reported', '+1,175.20 USDC']);
      for (const cell of await trades.locator('[data-cell="net"]').all()) {
        const net = await cell.boundingBox();
        expect(net.x + net.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      }
    }
    // Every chart in the preset draws a plot at least the kit's short canvas high.
    for (const id of preset.panels.filter((one) => one.startsWith('perps-chart'))) {
      const plot = await page.getByTestId(id).getByTestId('pc-host').boundingBox();
      expect(plot?.height ?? 0, id).toBeGreaterThanOrEqual(LEAST_PLOT);
    }
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${preset.tab.toLowerCase().replace(/ /g, '-')}-1440.png` });
  }
});

/** svc-trade's options policy as it answers with no settlement rule published (`optionsPolicyAnswer`, trade-call-schemas.ts). */
const OPTIONS_POLICY = {
  socket: 'socket.options-settlement-asset-law',
  settlementLawUnsetCode: 'trade.options_settlement_law_unset',
  fixingUnconfiguredCode: 'trade.options_fixing_unconfigured',
  termsIncompleteCode: 'trade.options_terms_incomplete',
  settlementAssetLawStamped: false,
  settlementFixingConfigured: false,
  statusLine: 'TEST',
  residual: 'TEST',
  blockers: ['settlement_asset_law', 'settlement_fixing', 'european_terms'],
  allowed: {
    nonOptionsListing: true,
    optionsListing: false,
    optionsOrders: true,
    paperOptionsOrders: true,
    liveOptionsOrders: false,
  },
  europeanOnly: true,
  fullCollateralV1: true,
  inventsLiveSet: false,
  inventsSettlementAsset: false,
  inventsIvSurface: false,
  ordersStillRefuseUntilEngine: false,
  liveOrdersStillRefuse: true,
  paperEngine: true,
};

/** svc-trade's options catalogue with the TEST figures of a test stack (`optionsCatalogueAnswer`, trade-call-schemas.ts). */
const OPTIONS_CATALOGUE = {
  rows: testChain
    .filter((m) => m.strike)
    .map((m) => ({
      marketId: m.symbol,
      symbol: m.symbol,
      underlying: m.base,
      expiry: m.expiryDatetime,
      strike: m.strike,
      type: m.optionType,
      style: 'european',
      settlement: 'TEST',
      bid: '1830',
      ask: '1890',
      iv: '0.54',
      openInterest: '845',
      volume: '312',
      chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
      delta: '0.3301',
      test: true,
      quoteReason: 'no_quote_feed',
    })),
  nextCursor: null,
  reason: 'trade.options_settlement_law_unset',
  quoteReason: 'no_quote_feed',
};

// The Options layout with paper (TEST) contracts listed: the contract picked opens the ticket over the desk, whole in the
// window, its figures say TEST, and Simulated returns draws its result at expiry inside the chain's panel.
for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the Options layout shows a paper contract, its ticket and its returns`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.route(/\/api\/v1\/markets(\?|$)/, (route) => route.fulfill({ json: testChain }));
    await page.route(/\/options\.policy(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_POLICY } } }));
    await page.route(/\/options\.catalogue(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_CATALOGUE } } }));
    // The paper contracts have never traded: svc-trade's candles for them are none.
    await page.route(/\/api\/v1\/ohlcv\/TEST-BTC-/, (route) => route.fulfill({ json: [] }));
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
    const chain = page.getByTestId('perps-option-chain');
    const shot = (name) =>
      process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png` }) : undefined;
    const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
    await expect(contract.getByRole('button', { name: /at 1,890 TEST$/ })).toBeVisible();
    await contract.scrollIntoViewIfNeeded();
    await shot('options-chain');
    // Every figure is whole, its TEST label included.
    const cells = await contract.getByRole('cell').evaluateAll((all) => all.map((el) => [el.textContent, el.scrollWidth - el.clientWidth]));
    expect(cells.slice(2, 6)).toEqual([
      ['312 TEST', 0],
      ['845 TEST', 0],
      ['21.8% TEST', 0],
      ['0.3301 TEST', 0],
    ]);
    // Side, type and expiry show above the chain with nothing pressed first.
    await expect(chain.getByRole('group', { name: 'Buy or sell' })).toBeVisible();
    await expect(chain.getByRole('group', { name: 'Call or put' })).toBeVisible();
    await expect(chain.getByLabel('Expiry')).toBeVisible();
    // A press anywhere on the row opens its ticket on one contract at the ask, with the mark and ask under the price.
    await contract.locator('.chain-strike').click();
    const ticket = page.getByTestId('perps-option-ticket');
    await expect(ticket.getByLabel('Size in contracts')).toHaveValue('1');
    await expect(ticket.getByLabel('Limit price')).toHaveValue('1890');
    await expect(ticket.getByTestId('perps-option-quote')).toHaveText('Mark 1,860 TEST · Ask 1,890 TEST');
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
    await expect(ticket).toBeHidden();
    // Enter on the row, as on a key, opens it too.
    await contract.focus();
    await page.keyboard.press('Enter');
    await expect(ticket).toBeVisible();
    await ticket.getByLabel('Limit price').fill('500');
    await shot('option-ticket');
    const box = await ticket.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
    await expect(ticket.getByRole('button', { name: 'Review order' })).toBeEnabled();
    // Long and Short at a phone's foot fill the perpetual ticket: not while the option ticket is shown.
    await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
    // / puts focus in the desk's market search.
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('/');
    await expect(page.locator('.pd-room .pd-panel-search input:visible').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Simulated returns', exact: true }).click();
    await expect(chain.getByText('60,500 TEST')).toBeVisible();
    const line = await chain.getByRole('img', { name: 'Line chart of the result at expiry' }).boundingBox();
    const panel = await chain.boundingBox();
    await shot('option-returns');
    expect(line.y + line.height).toBeLessThanOrEqual(panel.y + panel.height + 0.5);
    // The chart is now the contract's own: with no trade it draws nothing and says so; Sell to open brings the ticket
    // up at the bid.
    const contractChart = page.getByTestId('perps-contract-chart');
    await expect(contractChart).toContainText('No trade on this contract, so there is no price history to draw.');
    await expect(contractChart.locator('svg')).toHaveCount(0);
    await shot('contract-chart');
    await contractChart.getByRole('button', { name: /^Sell to open/ }).click();
    await expect(ticket.getByLabel('Limit price')).toHaveValue('1830');
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
  });

// On a phone the positions stack as cards, and the headers they hide must still leave a sort key a finger can
// reach: the Size key is drawn on screen, a real tap (no force) lands on it, and the column turns sorted with its arrow.
test('desk at 390x844: the positions can be sorted by Size with a tap (a real pointer click, no force)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  await expect(positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeVisible();
  const size = positions.locator('thead').getByRole('button', { name: /^Size/ });
  await size.scrollIntoViewIfNeeded();
  const box = await size.boundingBox();
  expect(box, 'the Size sort key has a box on screen').not.toBeNull();
  // A key a finger can find: not clipped to nothing.
  expect(box.width).toBeGreaterThanOrEqual(16);
  expect(box.height).toBeGreaterThanOrEqual(16);
  await size.click({ timeout: 5_000 });
  const head = positions.locator('thead th').filter({ has: page.getByRole('button', { name: /^Size/ }) });
  await expect(head).toHaveAttribute('aria-sort', 'descending');
  await expect(head.locator('.lt-arrow-down')).toHaveCount(1);
});

/**
 * The figures a running venue publishes for the demo world's perpetuals, which its recording leaves unpublished: a mark,
 * a funding rate (one paid each way) and open interest, each as wide as a live list shows them: the figures, not the
 * headers, are what widen the table.
 */
const LIVE_FIGURES = {
  'BTC-PERP': { mark: '59990', rate: '0.0000125', openInterest: '28412.53', change: '-3813', changePct: '-0.0598', volume: '2845123456.7' },
  'ETH-PERP': { mark: '3000', rate: '-0.0000125', openInterest: '612345.8', change: '112.35', changePct: '0.0389', volume: '912345678.9' },
};

/**
 * More perpetuals, as the TEST venue simulator lists them: longer symbols than the demo world's in the Market column, and
 * enough rows for a two-digit rank.
 */
const MORE_PERPS = ['XSTK', 'XSTD', 'XRSK', 'XLIQ', 'XFND', 'XBIL', 'XCRS', 'XTGM', 'XDEV'].map((base) => ({
  symbol: `${base}-PERP`,
  baseAsset: base,
  mark: '100',
  rate: '0.0000125',
  openInterest: '1500',
  change: '12.5',
  changePct: '0.1429',
  volume: '123456.7',
}));

/**
 * The demo world's markets answer with each perpetual's live figures filled in, and the simulator's perpetuals after them;
 * the venue's one ticker read gives each its day.
 */
async function publishLiveFigures(page, overrides = {}) {
  const days = [...Object.entries(LIVE_FIGURES), ...MORE_PERPS.map((m) => [m.symbol, m])].map(([symbol, live]) => [
    symbol,
    {
      symbol,
      ...Object.fromEntries(['last', 'high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((none) => [none, null])),
      quoteVolume: live.volume,
      mark: live.mark,
      change: live.change,
      changePct: live.changePct,
    },
  ]);
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: Object.fromEntries(days) }),
    }),
  );
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const listed = answer.json.value;
    const template = listed.find((m) => m.symbol === 'ETH-PERP');
    const extra = template ? MORE_PERPS.map((m) => ({ ...template, symbol: m.symbol, baseAsset: m.baseAsset })) : [];
    const markets = [...listed, ...extra].map((m) => {
      const base = MORE_PERPS.find((p) => p.symbol === m.symbol) ?? LIVE_FIGURES[m.symbol];
      const live = base && overrides[m.symbol] ? { ...base, ...overrides[m.symbol] } : (overrides[m.symbol] ?? base);
      if (!live) return m;
      return {
        ...m,
        mark: { known: true, value: live.mark },
        funding: {
          known: true,
          value: { rate: live.rate, intervalSeconds: 3600, nextFundingAt: new Date(DEMO_NOW + 3_600_000).toISOString() },
        },
        openInterest: { known: true, value: { size: live.openInterest, capSize: null } },
      };
    });
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify({ ...answer.json, value: markets }),
    });
  });
}

// The markets column at a 1440x900 computer, as the desk opens, shows each market's day whole (issue 12733): Market, its
// change in money and percent, Mark and Volume each lie inside the column's visible box with nothing scrolled, and no
// header's words are cut, with the figures a running venue publishes in the rows, not only the demo world's unpublished
// dashes. The other figures, Funding and Open interest among them, scroll in whole.
test('desk at 1440x900: the markets column shows Market, 24h chg, 24h %, Mark and Volume whole, the rest scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const markets = page.getByTestId('venue-contract-list');
  const table = markets.getByRole('grid', { name: 'Markets' });
  await expect(table.getByRole('row').nth(1)).toBeVisible();
  // The live figures are drawn: the widths below are measured with them in the rows.
  await expect(table.getByRole('row').filter({ hasText: 'BTC-PERP' })).toContainText('59,990');
  await expect(table.getByRole('row').filter({ hasText: 'ETH-PERP' })).toContainText('912.3M');
  await expect(table.getByRole('row').filter({ hasText: 'XDEV-PERP' })).toContainText('11');

  const measure = (column) => {
    const region = column.querySelector('.lt-table-scroll') ?? column;
    const r = region.getBoundingClientRect();
    return {
      scrolled: region.scrollLeft,
      regionStart: r.left,
      regionEnd: r.right,
      cells: [...column.querySelectorAll('thead th')].map((th) => {
        const box = th.getBoundingClientRect();
        // The header's words, measured as drawn: a range over its text, so a sort button's own clipping counts too.
        const range = document.createRange();
        range.selectNodeContents(th);
        const words = range.getBoundingClientRect();
        const clipped = [th, ...th.querySelectorAll('*')].some((el) => el.scrollWidth > el.clientWidth + 0.5);
        return { text: th.textContent.trim(), start: box.left, end: box.right, wordsEnd: words.right, clipped };
      }),
    };
  };
  const whole = (heads, text) => {
    const cell = heads.cells.find((c) => c.text === text);
    expect(cell, `${text} header: ${JSON.stringify(heads)}`).toBeTruthy();
    expect(cell.clipped, `${text} header's words cut: ${JSON.stringify(heads)}`).toBe(false);
    expect(cell.start, `${text} header starts in view: ${JSON.stringify(heads)}`).toBeGreaterThanOrEqual(heads.regionStart - 0.5);
    expect(cell.end, `${text} header ends in view: ${JSON.stringify(heads)}`).toBeLessThanOrEqual(heads.regionEnd + 0.5);
    expect(cell.wordsEnd, `${text} header's words end in view: ${JSON.stringify(heads)}`).toBeLessThanOrEqual(heads.regionEnd + 0.5);
  };
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/watchlist-1440.png` });
  const opened = await markets.evaluate(measure);
  expect(opened.scrolled).toBe(0);
  for (const text of ['Market', '24h chg', '24h %', 'Mark', 'Volume']) whole(opened, text);
  // The figures read as they come on screen widen their columns, so the end moves until they are drawn.
  await expect(async () => {
    await markets.getByRole('region', { name: 'Markets' }).evaluate((region) => region.scrollTo({ left: region.scrollWidth }));
    const scrolled = await markets.evaluate(measure);
    for (const text of ['Funding', 'Open interest']) whole(scrolled, text);
  }).toPass({ timeout: 10_000 });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/watchlist-1440-end.png` });
});

// The market search at a 1440x900 computer (intafaced issue 12226): with BTC-PERP picked in Markets, the watchlist's
// magnifier opens the whole popup over the workspace: its search box, the All, Perps and Spot chips, each result's open
// key from its first letter and its add key, and the close key all lie inside the window and are what a pointer hits
// there (no ancestor clips them), with the Markets column not scrolled sideways to show them. The Markets column is
// first narrowed as far as its border goes (a person may drag it there), so the popup is wider than the column.
test('desk at 1440x900: the market search popup shows its box, chips and results whole over the workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  // The border at the Markets column's end, moved back by keys until it stops: the column at its least width.
  const column = page.getByTestId('perps-markets');
  const end = (await column.boundingBox()).x + (await column.boundingBox()).width;
  const borders = page.getByRole('separator');
  let border = null;
  for (let i = 0; i < (await borders.count()); i += 1) {
    const box = await borders.nth(i).boundingBox();
    if (box && box.height > 300 && Math.abs(box.x + box.width / 2 - end) < 12) border = borders.nth(i);
  }
  expect(border, 'the Markets column has a border to drag').not.toBeNull();
  const least = await border.getAttribute('aria-valuemin');
  for (let i = 0; i < 24 && (await border.getAttribute('aria-valuenow')) !== least; i += 1) await border.press('ArrowLeft');
  await expect(border).toHaveAttribute('aria-valuenow', least);
  const narrow = await column.boundingBox();
  expect(narrow.width, 'the column is now narrower than the popup').toBeLessThan(320);

  const markets = page.getByTestId('venue-contract-list');
  await markets
    .getByLabel(/^BTC-PERP · /)
    .first()
    .click();
  await page.getByTestId('perps-market-search-open').click();
  const search = page.getByRole('dialog', { name: 'Search markets' });
  await expect(search).toBeVisible();
  await expect(search.getByRole('textbox', { name: 'Search markets', exact: true })).toBeFocused();
  await expect(search.locator('.pdm-hit').first()).toBeVisible();

  const seen = await search.evaluate((popup) => {
    // A part is seen whole when its box lies in the window and a pointer at its start, middle and end lands on it.
    const whole = (el) => {
      const r = el.getBoundingClientRect();
      const y = r.top + r.height / 2;
      const hits = [r.left + 2, r.left + r.width / 2, r.right - 2].map((x) => {
        const at = document.elementFromPoint(x, y);
        return at !== null && (at === el || el.contains(at));
      });
      return { left: r.left, right: r.right, inWindow: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, hits };
    };
    const parts = {
      field: popup.querySelector('input'),
      close: popup.querySelector('button[aria-label="Close"]'),
      ...Object.fromEntries([...popup.querySelectorAll('.pdm-chips button')].map((b) => [`chip ${b.textContent.trim()}`, b])),
    };
    for (const [i, hit] of [...popup.querySelectorAll('.pdm-hit')].slice(0, 3).entries()) {
      parts[`result ${i} open`] = hit.querySelector('.pdm-hit-open');
      const key = hit.querySelector('button:not(.pdm-hit-open)');
      if (key) parts[`result ${i} add`] = key;
    }
    const column = document.querySelector('[data-testid="perps-markets"]');
    const scrolled = [column, ...column.querySelectorAll('*')].some((el) => el.scrollLeft > 0);
    const c = column.getBoundingClientRect();
    return {
      scrolled,
      column: { left: c.left, right: c.right },
      parts: Object.fromEntries(Object.entries(parts).map(([k, el]) => [k, el ? whole(el) : null])),
    };
  });
  expect(seen.scrolled, `the Markets column scrolled sideways: ${JSON.stringify(seen)}`).toBe(false);
  // Every key drawn: the add keys too, when the signed-in list has loaded.
  for (const name of ['field', 'close', 'chip All', 'chip Perps', 'chip Spot', 'result 0 open', ...Object.keys(seen.parts)]) {
    const part = seen.parts[name];
    expect(part, `${name}: ${JSON.stringify(seen)}`).toBeTruthy();
    expect(part.inWindow, `${name} in the window: ${JSON.stringify(seen)}`).toBe(true);
    expect(part.hits, `${name} seen at its start, middle and end: ${JSON.stringify(seen)}`).toEqual([true, true, true]);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/market-search-1440.png` });
});

// S10: + beside the layout tabs opens the new-layout chooser, drawn whole over the desk: Start from scratch and
// each template lie inside the window, the point at each one's centre hits that option (nothing clips it or lies on
// it), and a real pointer click on a template adds and shows its layout. On a 390x844 phone + sits at the bar's end
// edge, so the chooser must still open whole inside the window.
for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: + opens the new-layout chooser over the desk, every option seen and clickable`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const add = page.getByTestId('perps-layout-add');
    await add.click();
    await expect(add).toHaveAttribute('aria-expanded', 'true');
    const chooser = page.getByRole('dialog', { name: 'New layout' });
    await expect(chooser).toBeVisible();
    const options = [
      'perps-preset-scratch',
      'perps-preset-trade',
      'perps-preset-chart-focus',
      'perps-preset-two-charts',
      'perps-preset-scanner',
      'perps-preset-pnl',
      'perps-preset-options',
    ];
    const seen = await page.evaluate((ids) => {
      return ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return {
          id,
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
          hits: !!hit && el.contains(hit),
          hit: hit?.outerHTML.slice(0, 120),
        };
      });
    }, options);
    for (const one of seen) {
      expect(one.hits, `${one.id} is the element at its own centre: ${JSON.stringify(one)}`).toBe(true);
      expect(one.top, one.id).toBeGreaterThanOrEqual(0);
      expect(one.bottom, one.id).toBeLessThanOrEqual(height + 0.5);
      expect(one.left, one.id).toBeGreaterThanOrEqual(0);
      expect(one.right, one.id).toBeLessThanOrEqual(width + 0.5);
    }
    await expect(chooser.getByRole('button', { name: /Start from scratch/ })).toBeVisible();
    await page.getByTestId('perps-preset-two-charts').click({ timeout: 5_000 });
    await expect(chooser).toHaveCount(0);
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    await expect(layouts.getByRole('button', { name: 'Two charts 2', exact: true })).toHaveAttribute('aria-current', 'true');
  });

// The positions panel at a 1440x900 computer, as the desk opens: the open position's close controls (its percentage
// field and its Close key) lie wholly inside the positions table's visible box, with nothing scrolled sideways.
test('desk at 1440x900: the open position shows its Close key and its percentage field with nothing scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  const row = positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await expect(row).toBeVisible();
  const close = row.getByTestId('venue-close');
  await expect(close.getByRole('button', { name: /^Close \d+%$/ })).toBeVisible();

  const fit = await positions.evaluate((panel) => {
    const region = panel.querySelector('.lt-table-scroll') ?? panel;
    const r = region.getBoundingClientRect();
    const control = panel.querySelector('tr[data-symbol="BTC-PERP"] [data-testid="venue-close"]');
    const box = (el) => {
      const b = el.getBoundingClientRect();
      return { start: b.left, end: b.right };
    };
    return {
      scrolled: region.scrollLeft,
      regionStart: r.left,
      regionEnd: r.right,
      field: box(control.querySelector('input')),
      key: box(control.querySelector('button')),
    };
  });
  expect(fit.scrolled).toBe(0);
  for (const [name, part] of [
    ['percentage field', fit.field],
    ['Close key', fit.key],
  ]) {
    expect(part.start, `${name} starts in view: ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.regionStart - 0.5);
    expect(part.end, `${name} ends in view: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.regionEnd + 0.5);
  }
});

// The Trade layout at a 1440x900 computer, as the desk opens with a position held: the positions panel, scrolled to its
// top, shows the first position's figures and its Close key inside its visible body, never below its edge (issue 12302).
test('desk at 1440x900: the first open position, its figures and its Close key show in the positions panel with nothing scrolled', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-blotter');
  const row = panel.getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await expect(row).toBeAttached();
  await expect(row.getByTestId('venue-close').getByRole('button', { name: /^Close \d+%$/ })).toBeAttached();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  });

  const fit = await panel.evaluate((root) => {
    const body = root.querySelector('.pd-panel-body');
    const tr = root.querySelector('[data-testid="venue-positions"] tr[data-symbol="BTC-PERP"]');
    // A figure's box is its drawn text (a range over the cell's contents), not the cell, which may be taller.
    const text = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const b = range.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    };
    const key = tr.querySelector('[data-testid="venue-close"] button').getBoundingClientRect();
    const b = body.getBoundingClientRect();
    return {
      scrolled: body.scrollTop,
      bodyTop: b.top,
      bodyBottom: b.bottom,
      market: text(tr.querySelector('td, th')),
      size: text(tr.querySelector('[data-cell="size"]')),
      liquidation: text(tr.querySelector('[data-cell="liquidation"]')),
      closeKey: { top: key.top, bottom: key.bottom },
    };
  });
  // As the desk opens: nothing scrolled.
  expect(fit.scrolled).toBe(0);
  for (const [name, part] of [
    ['market', fit.market],
    ['size', fit.size],
    ['liquidation price', fit.liquidation],
    ['Close key', fit.closeKey],
  ]) {
    expect(part.top, `${name} starts inside the panel: ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.bodyTop - 0.5);
    expect(part.bottom, `${name} ends inside the panel: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.bodyBottom + 0.5);
  }
});

// On a phone the positions stack as cards, and a card's close percent stays on one row with its Close key: the desk's
// stacked close controls are for the computer's table only, so the card's keys never run onto the next card.
test('desk at 390x844: a position card keeps its percentage field and its Close key on one row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const close = page.getByTestId('perps-blotter').locator('tr[data-symbol="BTC-PERP"] [data-testid="venue-close"]');
  await expect(close.getByRole('button', { name: /^Close \d+%$/ })).toBeVisible();
  const field = await close.locator('input').boundingBox();
  const key = await close.getByRole('button', { name: /^Close \d+%$/ }).boundingBox();
  // Side by side: the key starts after the field ends, and the two overlap in height.
  expect(key.x, JSON.stringify({ field, key })).toBeGreaterThanOrEqual(field.x + field.width - 0.5);
  expect(Math.min(field.y + field.height, key.y + key.height) - Math.max(field.y, key.y)).toBeGreaterThan(0);
  // Every key, wrapped ones too, ends inside its own card, clear of the next one.
  const past = await page
    .getByTestId('perps-blotter')
    .locator('tr[data-symbol="BTC-PERP"]')
    .evaluate(
      (row) =>
        Math.max(...[...row.querySelectorAll('button')].map((b) => b.getBoundingClientRect().bottom)) - row.getBoundingClientRect().bottom,
    );
  expect(past).toBeLessThanOrEqual(0);
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height} with no wallet: the account panel's key makes one, in the first screen, and Positions shows positions`, async ({
    page,
  }) => {
    await openNewTester(page, width, height);
    const go = page.getByTestId('perps-account').getByRole('link', { name: 'Make a wallet to trade', exact: true });
    await expect(go).toBeInViewport({ ratio: 1 });
    await expect(go).toHaveAttribute('href', '/wallet/embedded');

    const blotter = page.getByTestId('perps-blotter');
    const empty = await blotter.getByTestId('perps-empty-positions').boundingBox();
    const facts = await blotter.getByTestId('venue-header').boundingBox();
    expect(empty.y + empty.height, 'the contract facts come after the positions').toBeLessThanOrEqual(facts.y);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/no-wallet-${width}.png` });
  });

  test(`desk at ${width}x${height}, not verified: the chart shows, and the account panel's key opens verification`, async ({ page }) => {
    await openNewTester(page, width, height, () => refuseUnverified(page));
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeVisible();
    await expect(page.getByTestId('perps-chart-last')).toHaveText(/\d/);
    const account = page.getByTestId('perps-account');
    const go = account.getByRole('link', { name: 'Verify now', exact: true });
    await expect(go).toBeInViewport({ ratio: 1 });
    // One step at a time: no wallet is asked for yet, and no read is called a failure.
    await expect(page.getByText(/wallet to trade|Connect (the|a) wallet/)).toHaveCount(0);
    await expect(page.getByTestId('venue-read-problem')).toHaveCount(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/unverified-${width}.png` });
    await go.click();
    await expect(page).toHaveURL(/\/verification$/);
  });
}

test('desk at 1440x900 with a wallet and no trading session: the account panel’s key brings up the session’s own', async ({ page }) => {
  await openDesk(page, 1440, 900);
  const start = page.getByRole('button', { name: 'Start trading session', exact: true });
  await expect(start).not.toBeInViewport();
  await page.getByTestId('perps-account').getByRole('button', { name: 'Start trading', exact: true }).click();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(start).toBeFocused();
});

/** The desk as a new tester opens it: signed in, with no wallet in the browser. */
async function openNewTester(page, width, height, routes = async () => {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routes();
  await page.goto('/trade/perps');
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

/** svc-trade's answers for a person below the trading level: its private reads refuse, its public ones answer. */
async function refuseUnverified(page) {
  await page.route(/\/api\/v1\/venue\/(markets|book|trades|candles|best-prices)(\?|$)/, (route) =>
    route.fulfill({
      status: 403,
      json: {
        code: 'PermissionDenied',
        message: 'Verification tier "basic" required for trade in GB',
        intafacedCode: 'denied.kyc_required',
        requiredTier: 'basic',
      },
    }),
  );
  await page.route(/\/api\/v1\/venue\/chart-candles\?/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url().replace('chart-candles', 'candles'), 'GET', null, { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ status: answer.status, json: { ...answer.json, depth: 720 } });
  });
}

// The account panel (intafaced issue 12294): part of the desk's default layout, so nothing opens it. Its heading, its
// Deposit key and its first words lie inside the window and are what a pointer hits there, on a 390x844 phone too; before
// a wallet is connected it says to connect one, and with one it shows the equity.
for (const { width, height, wallet } of [
  { width: 390, height: 844, wallet: false },
  { width: 390, height: 844, wallet: true },
  { width: 1440, height: 900, wallet: true },
])
  test(`desk at ${width}x${height}${wallet ? '' : ' before a wallet is connected'}: the account panel shows whole inside the window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    if (wallet) await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const panel = page.getByTestId('perps-account');
    await expect(panel.getByRole('heading', { name: /Perp account/ })).toBeVisible();
    if (wallet) await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');
    else await expect(panel).toContainText('Connect the wallet your venue account belongs to, and its equity shows here.');

    const seen = await panel.evaluate((box) => {
      const parts = [
        box.querySelector('.account-head h2'),
        box.querySelector('.account-head .deposit'),
        box.querySelector('.account-note, .account-balance'),
      ];
      return parts.map((el, i) => {
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
        return {
          id: ['heading', 'deposit', 'words'][i],
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
          hits: el === at || el.contains(at),
        };
      });
    });
    for (const one of seen) {
      expect(one.hits, `${one.id} is the element at its own place: ${JSON.stringify(one)}`).toBe(true);
      expect(one.left, `${one.id}: ${JSON.stringify(one)}`).toBeGreaterThanOrEqual(0);
      expect(one.right, `${one.id}: ${JSON.stringify(one)}`).toBeLessThanOrEqual(width + 0.5);
      expect(one.top, `${one.id}: ${JSON.stringify(one)}`).toBeGreaterThanOrEqual(0);
      expect(one.bottom, `${one.id}: ${JSON.stringify(one)}`).toBeLessThanOrEqual(height + 0.5);
    }
  });

// With a position open, what every stop and every target would make or lose, and the key that flattens everything, lie
// inside the account panel as it opens (J-derivatives-32 #1: "at the top").
test('desk at 1440x900: the stop and target totals and Flatten show whole in the account panel with nothing scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-account');
  await expect(panel.getByTestId('venue-risk-targets')).toBeAttached();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/account-totals-1440.png` });
  const seen = await panel.evaluate((box) => {
    const body = box.querySelector('.pd-panel-body');
    return {
      scrolled: body.scrollTop,
      bottom: body.getBoundingClientRect().bottom,
      parts: ['[data-testid="venue-risk-stops"]', '[data-testid="venue-risk-targets"]', '.xd-hold'].map((id) => ({
        id,
        bottom: box.querySelector(id).getBoundingClientRect().bottom,
      })),
    };
  });
  expect(seen.scrolled).toBe(0);
  for (const one of seen.parts) expect(one.bottom, `${one.id}: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(seen.bottom + 0.5);
});

// Every key on a position's own row lies inside the positions panel, none cut at its edge: the narrow column of the
// default layout at 1440 wide, and Chart focus at 1440 and at 1920.
for (const { width, height, tab } of [
  { width: 1440, height: 900, tab: 'Trade' },
  { width: 1440, height: 900, tab: 'Chart focus' },
  { width: 1920, height: 1080, tab: 'Chart focus' },
])
  test(`desk at ${width}x${height}, ${tab}: every position key shows whole`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: tab, exact: true }).click();
    const panel = page.getByTestId('perps-blotter');
    await expect(panel.getByRole('button', { name: 'Reverse' }).first()).toBeVisible();
    const cut = await panel.evaluate((box) => {
      const edge = box.getBoundingClientRect();
      return [...box.querySelectorAll('tr[data-symbol] button')]
        .filter((key) => key.getClientRects().length > 0)
        .map((key) => ({ name: key.textContent, left: key.getBoundingClientRect().left, right: key.getBoundingClientRect().right }))
        .filter((key) => key.left < edge.left - 0.5 || key.right > edge.right + 0.5);
    });
    expect(cut).toEqual([]);
  });

// The Trade layout's narrow column shows every position's result and liquidation price, with their headers, as the desk
// opens: nothing scrolled, no figure on another, and what is drawn at each figure's place is that figure (issue 12820).
test('desk at 1440x900: each position shows its unrealised result and liquidation price with nothing scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  await expect(positions.locator('tbody tr')).toHaveCount(2);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/positions-1440.png` });

  const seen = await positions.evaluate((list) => {
    const body = list.closest('.pd-panel-body');
    const region = list.querySelector('.lt-table-scroll');
    const edge = body.getBoundingClientRect();
    const words = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const b = range.getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
    };
    const heads = [...list.querySelectorAll('thead th')].filter((th) => th.getClientRects().length > 0);
    const cells = [...heads, ...list.querySelectorAll('tbody td:not([data-cell="actions"])')];
    const parts = cells.map((cell) => {
      const box = words(cell);
      const at = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
      const inside =
        box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5 && box.top >= edge.top - 0.5 && box.bottom <= edge.bottom + 0.5;
      const row = cell.closest('tr').getAttribute('data-symbol') ?? 'header';
      return { name: `${row} ${cell.dataset.cell ?? ''} ${cell.textContent}`, ...box, seen: inside && at !== null && cell.contains(at) };
    });
    return {
      scrolled: [body.scrollTop, region.scrollLeft],
      results: [...list.querySelectorAll('tbody [data-cell="unrealised"], tbody [data-cell="liquidation"]')].length,
      hidden: parts.filter((one) => !one.seen).map((one) => one.name),
      overlaps: parts.flatMap((a, i) =>
        parts
          .slice(i + 1)
          .filter(
            (b) =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5,
          )
          .map((b) => `${a.name} on ${b.name}`),
      ),
    };
  });
  expect(seen).toEqual({ scrolled: [0, 0], results: 4, hidden: [], overlaps: [] });
});

// The positions panel's tabs hold still under the pointer: the chosen one is larger, so a hover that shrank it moved it
// out from under the pointer and back, every frame, and no tab could be pressed.
test('desk at 1440x900: each tab of the positions panel holds still under the pointer and can be pressed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const blotter = page.getByTestId('venue-blotter');
  for (const name of ['History', 'Funding', 'Open orders', 'Positions']) {
    const tab = blotter.getByRole('button', { name, exact: true });
    await tab.click({ timeout: 5_000 });
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
  }
});

/** The demo venue's own listing and market states, each perpetual's entry copied under TEST symbols to make `total`. */
async function listMorePerps(page, total) {
  const widen = (list) => {
    const perps = list.filter((m) => m.kind === 'perpetual');
    const extra = Array.from({ length: Math.max(0, total - perps.length) }, (_, i) => {
      const base = `TST${String(i + 1).padStart(2, '0')}`;
      return { ...perps[i % perps.length], symbol: `${base}-PERP`, baseAsset: base };
    });
    return [...list, ...extra];
  };
  for (const [path, at] of [
    ['/api/v1/venue/markets', (json, f) => ({ ...json, value: f(json.value) })],
    ['/api/v1/venue/market-states', (json, f) => ({ ...json, value: { ...json.value, markets: f(json.value.markets) } })],
  ])
    await page.route(
      (url) => url.pathname === path,
      (route) => {
        const r = route.request();
        const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
        return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(at(answer.json, widen)) });
      },
    );
}

// The default desk's Markets panel at a computer, with more perpetuals listed than it shows at once: every perpetual a
// distinct numbered row, "+ Add" below the list and the venue's information below that, no text drawn over other text.
test('desk at 1440x900: the Markets rows, + Add and the venue information are drawn apart', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await listMorePerps(page, 16);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-markets');
  const grid = panel.getByRole('grid', { name: 'Markets' });
  const rows = grid.getByRole('row').filter({ has: page.getByRole('gridcell') });
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count, 'every perpetual listed is a row').toBe(16);
  for (let i = 0; i < count; i++) await expect(rows.nth(i).getByRole('gridcell').first()).toHaveText(String(i + 1));

  const add = panel.getByTestId('perps-watchlist-add');
  const list = await panel.getByTestId('venue-contract-list').boundingBox();
  const addBox = await add.boundingBox();
  expect(addBox.y, '+ Add starts below the list').toBeGreaterThanOrEqual(list.y + list.height - 0.5);
  // Each row, as far as it is painted (cut to every box that scrolls or clips it), lies clear of "+ Add" and of
  // everything after the markets column: the venue's information.
  const crossings = await panel.evaluate((root) => {
    const column = root.querySelector('[data-testid="perps-watchlist"]');
    const painted = (el) => {
      let r = el.getBoundingClientRect();
      let box = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const c = getComputedStyle(a);
        if (c.overflowX === 'visible' && c.overflowY === 'visible') continue;
        r = a.getBoundingClientRect();
        box = {
          top: Math.max(box.top, r.top),
          bottom: Math.min(box.bottom, r.bottom),
          left: Math.max(box.left, r.left),
          right: Math.min(box.right, r.right),
        };
      }
      return box.bottom - box.top > 1 && box.right - box.left > 1 ? box : null;
    };
    const others = [column.querySelector('[data-testid="perps-watchlist-add"]')];
    for (let next = column.nextElementSibling; next; next = next.nextElementSibling) others.push(next);
    const found = [];
    for (const row of column.querySelectorAll('tbody tr')) {
      const a = painted(row);
      if (!a) continue;
      for (const other of others) {
        const b = painted(other);
        if (!b) continue;
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (across > 1 && down > 1) found.push(`${row.textContent.trim().slice(0, 20)} × ${other.textContent.trim().slice(0, 30)}`);
      }
    }
    return found;
  });
  expect(crossings, 'a Markets row drawn over + Add or the venue information').toEqual([]);
});

// The chart's head is one slim row at 1440: the market, the last price and the change (with its "since") on
// the left, every toolbar key and the ⋮ menu on the same line at its end, none wrapped onto a second row.
test('desk at 1440x900: the chart head keeps the market, price, change and every toolbar key on one row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDayTicker(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('perps-chart-last')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-change')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-change')).toContainText('24h');
  const row = await chart.evaluate((panel) => {
    const head = panel.querySelector('.pd-panel-head');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const keys = [...head.querySelectorAll('.chart-tools > button')];
    return {
      head: box(head),
      search: box(head.querySelector('.pd-panel-search')),
      figures: [...head.querySelectorAll('.chart-price, .chart-change')].map(box),
      keys: keys.map(box),
    };
  });
  const middle = (b) => (b.top + b.bottom) / 2;
  const line = middle(row.search);
  const parts = [...row.figures, ...row.keys];
  // One line: every part's middle within a few pixels of the market's, and the head no taller than a slim row: the
  // redesign's panel head, 44 with its rule.
  for (const part of parts) expect(Math.abs(middle(part) - line), JSON.stringify(row)).toBeLessThanOrEqual(4);
  expect(row.head.bottom - row.head.top, JSON.stringify(row.head)).toBeLessThanOrEqual(44);
  // Nothing past the panel's end: the last key (the panel's menu) ends inside the head.
  expect(row.keys.at(-1).right).toBeLessThanOrEqual(row.head.right + 0.5);
  // The keys sit after the figures, at the row's end.
  expect(row.keys[0].left).toBeGreaterThanOrEqual(Math.max(...row.figures.map((f) => f.right)));
  // The candle's open, high, low and close are each shown whole in the order bar, no digit cut.
  const whole = await chart.locator('.ohlc').evaluate((bar) => {
    const b = bar.getBoundingClientRect();
    return [...bar.querySelectorAll('[data-testid="pc-ohlc"]')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right <= b.right + 0.5 && r.bottom <= b.bottom + 0.5;
    });
  });
  expect(whole).toEqual([true, true, true, true]);
});

// A 390 px phone: the layout strip runs past the window's edge, and it shows that it does. Until it is scrolled to its
// end a shade covers its end edge, + beside it stays whole in the window, and scrolled to its end the shade lifts and
// the last tab's menu key shows whole.
test('desk at 390x844: the layout strip fades at its end edge until scrolled there, with + always whole', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.getByRole('button', { name: 'Two charts', exact: true })).toBeAttached();
  // Measured until the bar settles (its chips fill in as the demo world answers).
  const measure = () =>
    layouts.evaluate((strip) => {
      const whole = (key) => {
        const b = key.getBoundingClientRect();
        return b.left >= -0.5 && b.right <= innerWidth + 0.5;
      };
      const keys = [...strip.querySelectorAll('button')];
      return {
        more: strip.scrollWidth - strip.clientWidth > 0,
        faded: getComputedStyle(strip, '::after').content !== 'none',
        add: whole(document.querySelector('[data-testid="perps-layout-add"]')),
        last: whole(keys.at(-1)),
      };
    });
  // As the desk opens: more tabs than fit, the end edge faded, + whole.
  await expect.poll(measure, { timeout: 10_000 }).toMatchObject({ more: true, faded: true, add: true });
  // Scrolled to its end: the fade lifts and the last tab's menu key shows whole.
  await layouts.evaluate((strip) => strip.scrollTo({ left: strip.scrollWidth }));
  await expect.poll(measure, { timeout: 10_000 }).toEqual({ more: true, faded: false, add: true, last: true });
});

// The ticket's Order type list at a 1440x900 computer: opened, every option shows whole on one line inside the window,
// a refused type's words included, none scrolled out of the list (a proof read saw them wrapped one word
// a line in a strip as narrow as the key).
test('desk at 1440x900: the order ticket’s Order type list shows every option whole, each on one line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const types = page.getByTestId('perps-ticket').getByTestId('venue-order-types');
  await types.getByRole('combobox', { name: 'Order type', exact: true }).click();
  const list = types.getByRole('listbox');
  await expect(list).toBeVisible();
  const seen = await list.evaluate((box) => {
    const at = box.getBoundingClientRect();
    return {
      scrolls: box.scrollHeight > box.clientHeight + 0.5,
      options: [...box.querySelectorAll('[role="option"]')].map((o) => {
        const b = o.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(o).lineHeight) || parseFloat(getComputedStyle(o).fontSize) * 1.5;
        const range = document.createRange();
        range.selectNodeContents(o);
        return {
          text: o.textContent,
          lines: range.getClientRects().length,
          inList: b.top >= at.top - 0.5 && b.bottom <= at.bottom + 0.5 && b.left >= at.left - 0.5 && b.right <= at.right + 0.5,
          inWindow: b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth,
          tall: b.height < line * 2.5,
        };
      }),
    };
  });
  expect(seen.options.length, 'the list has its options').toBeGreaterThanOrEqual(2);
  expect(seen.scrolls, 'the list scrolls inside itself').toBe(false);
  for (const o of seen.options) expect(o, o.text ?? '').toMatchObject({ lines: 1, inList: true, inWindow: true, tall: true });
});

// The Trade layout at 1710x985 and 1440x900 computers: a limit order filled in, the ticket at its top. Its foot, Clear and
// Review long, sits inside the panel's visible body with nothing drawn under it, the fields scrolling above (issue 12329).
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: the order ticket shows Clear and Review long at its visible foot with nothing scrolled`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const ticket = page.getByTestId('perps-ticket');
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
    await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
    const clear = ticket.getByTestId('perps-ticket-clear');
    const review = ticket.getByRole('button', { name: 'Review long' });
    await expect(clear).toBeAttached();
    await expect(review).toBeAttached();
    // The ticket at its top: the order panel scrolled to the ticket's first line, its fields unscrolled. A live trading
    // session puts the ticket first in the column; the demo world's trader has none, so the offer to start one sits above.
    await ticket.evaluate((panel) => {
      const body = panel.querySelector('.pd-panel-body');
      for (const box of panel.querySelectorAll('.pdt-fields')) box.scrollTop = 0;
      body.scrollTop += panel.querySelector('[data-testid="venue-ticket"]').getBoundingClientRect().top - body.getBoundingClientRect().top;
      return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    });

    const fit = await ticket.evaluate((panel) => {
      const body = panel.querySelector('.pd-panel-body').getBoundingClientRect();
      const keys = [
        panel.querySelector('[data-testid="perps-ticket-clear"]'),
        [...panel.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Review long'),
      ];
      return {
        body: { top: body.top, bottom: body.bottom },
        window: innerHeight,
        keys: keys.map((key) => {
          const r = key.getBoundingClientRect();
          // What is drawn at the key's centre is the key itself: no field or note lies under or over it.
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return { name: key.textContent.trim(), top: r.top, bottom: r.bottom, own: !!hit && key.contains(hit) };
        }),
      };
    });
    for (const key of fit.keys) {
      expect(key.top, `${key.name} starts inside the order panel: ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.body.top - 0.5);
      expect(key.bottom, `${key.name} ends inside the order panel's visible body: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(
        Math.min(fit.body.bottom, fit.window) + 0.5,
      );
      expect(key.own, `${key.name} is the one thing drawn at its centre: ${JSON.stringify(fit)}`).toBe(true);
    }
  });

// An order the venue refuses twice over, a price outside its band and a size above its largest order: with both refusals
// and the split offer showing, the ticket's fields keep a usable height and take a click, so the price can be moved to the
// band's edge and the order reviewed again (issue 12756).
for (const [width, height, place] of [
  [1280, 800, 'docked'],
  [1440, 900, 'docked'],
  [1440, 900, 'over the desk'],
]) {
  test(`desk at ${width}x${height}: a refused order keeps its fields and Review within reach to correct it, the ticket ${place}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    // The wallet signs each order, so Review is open without a trading session.
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
    await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const width = { widthBps: '500', usualWidthBps: '500', widened: false, reason: null };
      const band = { ...width, bandReference: '60000', bandLow: '57000', bandHigh: '63000' };
      const value = answer.json.value.map((m) =>
        m.symbol === 'BTC-PERP' ? { ...m, priceBand: { known: true, value: band }, maxOrderQty: '1', maxOrderNotional: null } : m,
      );
      return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    // Chart focus has the ticket in the window; Trade has it below, so an order opens it over the desk.
    if (place === 'docked') await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
    else await page.getByTestId('perps-chart-long').click();
    await expect(page.getByTestId('perps-floating-ticket')).toHaveCount(place === 'docked' ? 0 : 1);
    const ticket = page.getByTestId('perps-ticket');
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('50000');
    await ticket.getByRole('textbox', { name: /^Size/ }).fill('2');
    const review = ticket.getByRole('button', { name: 'Review long' });
    await expect(review).toBeInViewport({ ratio: 0.95 });
    await review.click({ timeout: 5_000 });
    const bandRefusal = ticket.locator('[data-code="trade.venue.price_outside_venue_band"]');
    // Both refusals come into view by themselves.
    await expect(bandRefusal).toBeInViewport({ ratio: 0.95 });
    await expect(ticket.locator('[data-code="trade.venue.order_above_venue_max"]')).toBeInViewport({ ratio: 0.95 });
    await expect(ticket.getByTestId('venue-split-offer')).toBeVisible();

    // Room for three rows of the ticket at least: a field, its words and the next one.
    const fields = await ticket.locator('.pdt-fields').boundingBox();
    expect(fields.height, 'the fields keep a usable height under the refusals').toBeGreaterThanOrEqual(9 * 16);
    await ticket.getByRole('switch', { name: 'Move a price outside the band to its edge' }).click({ timeout: 5_000 });
    await expect(bandRefusal).toHaveCount(0);
    await review.click({ timeout: 5_000 });
    await expect(ticket.getByTestId('venue-price-moved')).toContainText('57000');
    await expect(ticket.getByTestId('venue-split-offer').getByRole('button')).toBeEnabled();
  });
}

// On a 390x844 phone (issue 12596): sorting Markets by Funding reorders the list, and each phone row still draws its
// Funding and Open interest figures inside the window with their column labels, never hidden behind the phone cutoff.
test('desk at 390x844: phone market rows show Funding and Open interest figures whole after sorting by Funding', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page, { 'XSTD-PERP': { openInterest: '0' } });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const markets = page.getByTestId('venue-contract-list');
  const sorts = markets.getByRole('group', { name: 'Sort the list' });
  await expect(sorts.getByRole('button', { name: 'Funding', exact: true })).toBeVisible();
  await sorts.getByRole('button', { name: 'Funding', exact: true }).click();
  await expect(sorts.getByRole('button', { name: 'Funding', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Highest funding first: BTC-PERP (+0.00125%) ahead of ETH-PERP (-0.00125%).
  const symbols = await markets.locator('tbody tr[data-symbol]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')));
  expect(symbols.indexOf('BTC-PERP')).toBeGreaterThanOrEqual(0);
  expect(symbols.indexOf('ETH-PERP')).toBeGreaterThan(symbols.indexOf('BTC-PERP'));

  for (const [symbol, expected] of [
    ['BTC-PERP', { Funding: '0.00125%', 'Open interest': '1.7B' }],
    ['XSTD-PERP', { Funding: '0.00125%', 'Open interest': '0' }],
  ]) {
    const row = markets.locator(`tbody tr[data-symbol="${symbol}"]`);
    await row.scrollIntoViewIfNeeded();
    for (const [label, value] of Object.entries(expected)) {
      const cell = row.locator(`td[data-label="${label}"]`);
      await expect(cell, `${symbol} ${label} is visible on a phone`).toBeVisible();
      await expect(cell).toHaveText(value);
      const seen = await cell.evaluate((td) => {
        const r = td.getBoundingClientRect();
        const before = getComputedStyle(td, '::before').content;
        return {
          width: r.width,
          height: r.height,
          left: r.left,
          right: r.right,
          clipped: td.scrollWidth > td.clientWidth + 1,
          before,
        };
      });
      expect(seen.width, `${symbol} ${label} has width: ${JSON.stringify(seen)}`).toBeGreaterThan(20);
      expect(seen.height, `${symbol} ${label} has height: ${JSON.stringify(seen)}`).toBeGreaterThan(10);
      expect(seen.left, `${symbol} ${label} starts in view: ${JSON.stringify(seen)}`).toBeGreaterThanOrEqual(-0.5);
      expect(seen.right, `${symbol} ${label} ends in view: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(390.5);
      expect(seen.clipped, `${symbol} ${label} is not clipped: ${JSON.stringify(seen)}`).toBe(false);
      expect(seen.before, `${symbol} ${label} carries its label`).toBe(`"${label}"`);
    }
    // Visible cells in the row do not overlap one another.
    const overlaps = await row.evaluate((tr) => {
      const cells = [...tr.querySelectorAll('td')]
        .filter((td) => getComputedStyle(td).display !== 'none')
        .map((td) => ({ label: td.getAttribute('data-label'), box: td.getBoundingClientRect() }));
      const hit = [];
      for (let i = 0; i < cells.length; i += 1) {
        for (let j = i + 1; j < cells.length; j += 1) {
          const a = cells[i].box;
          const b = cells[j].box;
          const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (across > 1 && down > 1) hit.push(`${cells[i].label} × ${cells[j].label}`);
        }
      }
      return hit;
    });
    expect(overlaps, `${symbol} phone row cells drawn apart`).toEqual([]);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/markets-phone-390.png` });
});

/** Answer an account record's reads and writes in memory (the desk's settings, unless named), so a change commits on the demo world. */
async function routeDeskSettings(page, namespace = 'trade.desk.settings', value = null) {
  let version = 0;
  await page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/preferences.get')) {
      const input = JSON.parse(url.searchParams.get('input') ?? '{}');
      if (input.namespace !== namespace) return route.fallback();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: { data: { namespace, version, value } } }),
      });
    }
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.namespace !== namespace) return route.fallback();
    version += 1;
    value = body.value ?? null;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        result: { data: { namespace, version, value, outcome: 'stored' } },
      }),
    });
  });
}

// A person's own watchlist (issue 12733), at a computer and on a phone: a market removed and one moved up stay so after
// the page is loaded again, on the same list, and the row's keys are seen whole where a pointer presses them.
for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: a watchlist keeps its removal, its order and its place on the desk after a reload`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await publishLiveFigures(page);
    const symbols = ['ETH-PERP', 'XSTK-PERP', 'BTC-PERP'];
    await routeDeskSettings(page, 'trade.watchlists', [
      { id: 'majors', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }] },
    ]);
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });

    const panel = page.getByTestId('perps-markets');
    const rows = panel.locator('tbody tr[data-symbol]');
    const order = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute('data-symbol')));
    await panel.getByTestId('perps-watchlist-switch').click();
    await page.getByRole('menuitemradio', { name: 'Majors' }).click();
    await expect.poll(order).toEqual(symbols);

    const keys = rows.nth(1).locator('.pdm-row-keys');
    const remove = keys.getByRole('button', { name: 'Remove XSTK-PERP from Majors' });
    // On a phone the page scrolls: the row in the middle of the window, as a person scrolls to it, so its whole card is
    // on screen before the pointer.
    if (width < 1024) await rows.nth(1).evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await rows
      .nth(1)
      .getByRole('button', { name: /^XSTK-PERP · / })
      .hover();
    // Nothing scrolled sideways to reach them.
    expect(await panel.getByRole('region', { name: 'Markets' }).evaluate((region) => region.scrollLeft)).toBe(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/own-list-${width}.png` });
    for (const key of await keys.getByRole('button').all()) await expect(key).toBeInViewport({ ratio: 0.99 });
    await remove.click();
    await expect.poll(order).toEqual(['ETH-PERP', 'BTC-PERP']);
    await panel.getByRole('button', { name: 'Move BTC-PERP up' }).click();
    await expect.poll(order).toEqual(['BTC-PERP', 'ETH-PERP']);

    await page.reload();
    await expect(panel.getByTestId('perps-watchlist-switch')).toHaveText('Majors');
    await expect.poll(order).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

// On a 390x844 phone, opening Drawing tools and picking Horizontal line leaves the price plot open for drawing:
// the drawing palette does not cover the plot, a real pointer click in the middle of the plot places the line, and
// Undo turns enabled.
test('desk at 390x844: the drawing palette leaves the price plot uncovered so tapping its middle places a line and enables Undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);

  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();

  await chart.getByTestId('perps-chart-drawings').click();
  const fly = chart.getByTestId('perps-fly-drawings');
  await expect(fly).toBeVisible();

  await fly.getByRole('button', { name: 'Lines', exact: true }).click();
  const horizontal = fly.getByRole('button', { name: 'Horizontal line', exact: true });
  await horizontal.click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'true');
  const undo = fly.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeDisabled();

  // Bring the price plot into view so a real tap lands where a person taps it while the palette stays open.
  await plot.scrollIntoViewIfNeeded();
  const sample = await chart.evaluate((panel) => {
    const host = panel.querySelector('[data-testid="pc-host"]');
    const palette = panel.querySelector('[data-testid="perps-fly-drawings"]');
    const r = host.getBoundingClientRect();
    const p = palette.getBoundingClientRect();
    let intercepted = 0;
    const total = 20;
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 5; col++) {
        const x = r.left + r.width * (0.12 + col * 0.17);
        const y = r.top + r.height * (0.15 + row * 0.22);
        const hit = document.elementFromPoint(x, y);
        if (hit && palette.contains(hit)) intercepted += 1;
      }
    }
    const midX = r.left + r.width * 0.5;
    const midY = r.top + r.height * 0.5;
    const midHit = document.elementFromPoint(midX, midY);
    return {
      intercepted,
      total,
      midX,
      midY,
      midInPlot: !!midHit && host.contains(midHit),
      midInPalette: !!midHit && palette.contains(midHit),
      plot: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
      palette: { left: p.left, top: p.top, right: p.right, bottom: p.bottom, width: p.width, height: p.height },
    };
  });
  expect(sample.intercepted, `palette intercepted plot points: ${JSON.stringify(sample)}`).toBe(0);
  expect(sample.midInPalette, `palette covers the middle of the plot: ${JSON.stringify(sample)}`).toBe(false);
  expect(sample.midInPlot, `plot middle is hittable: ${JSON.stringify(sample)}`).toBe(true);

  await page.mouse.click(sample.midX, sample.midY);
  await expect(fly).toBeVisible();
  await expect(undo).toBeEnabled();
  await expect(fly.getByRole('button', { name: /^Horizontal line \d+$/ })).toBeVisible();
  const drawn = await plot.evaluate((el) => el.readDrawnLines?.().length ?? 0);
  expect(drawn).toBe(1);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/draw-palette-390.png` });
});

// At 1440x900 in the Trade layout, the drawing flyover stays a slim rail along the plot's end edge so the middle of
// the price plot stays open for drawing while the palette is open.
test('desk at 1440x900: the drawing flyover sits along the plot edge and leaves the middle open for drawing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);

  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();

  await chart.getByTestId('perps-chart-drawings').click();
  const fly = chart.getByTestId('perps-fly-drawings');
  await expect(fly).toBeVisible();

  await fly.getByRole('button', { name: 'Lines', exact: true }).click();
  const horizontal = fly.getByRole('button', { name: 'Horizontal line', exact: true });
  await horizontal.click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'true');
  const undo = fly.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeDisabled();

  const fit = await chart.evaluate((panel) => {
    const host = panel.querySelector('[data-testid="pc-host"]');
    const palette = panel.querySelector('[data-testid="perps-fly-drawings"]');
    const r = host.getBoundingClientRect();
    const p = palette.getBoundingClientRect();
    const midX = r.left + r.width * 0.5;
    const midY = r.top + r.height * 0.5;
    const midHit = document.elementFromPoint(midX, midY);
    return {
      midX,
      midY,
      midInPlot: !!midHit && host.contains(midHit),
      midInPalette: !!midHit && palette.contains(midHit),
      overflowX: palette.scrollWidth - palette.clientWidth,
      plotWidth: r.width,
      paletteWidth: p.width,
    };
  });
  expect(fit.midInPalette, `desktop palette covers plot middle: ${JSON.stringify(fit)}`).toBe(false);
  expect(fit.midInPlot, `desktop plot middle is hittable: ${JSON.stringify(fit)}`).toBe(true);
  expect(fit.overflowX, `desktop palette overflows horizontally: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(1);

  await page.mouse.click(fit.midX, fit.midY);
  await expect(fly).toBeVisible();
  await expect(undo).toBeEnabled();
  const drawn = await plot.evaluate((el) => el.readDrawnLines?.().length ?? 0);
  expect(drawn).toBe(1);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/draw-palette-1440.png` });
});

// The panel gallery: every panel it adds is drawn inside the window with none on another, and a panel dragged by its name
// onto another's side docks there.
test('desk at 1440x900: panels added from the gallery are all drawn, and one dragged by its row docks where it is dropped', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;
  /** Every panel's box, each inside the window (the order ticket may wait below it) and none on another. */
  const boxes = async () => {
    const all = await page
      .getByTestId('perps-frame')
      .locator('section.pd-panel')
      .evaluateAll((els) =>
        els.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { id: el.getAttribute('data-testid'), x, y, width, height };
        }),
      );
    for (const a of all) {
      expect(a.x + a.width, a.id).toBeLessThanOrEqual(1440 + 0.5);
      if (a.id !== 'perps-ticket' || a.y < 900 - 0.5) expect(a.y + a.height, a.id).toBeLessThanOrEqual(900 + 0.5);
      expect(Math.min(a.width, a.height), a.id).toBeGreaterThan(60);
      for (const b of all) {
        if (a === b) continue;
        const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(across > 1 && down > 1, `${a.id} on ${b.id}`).toBe(false);
      }
    }
    return all;
  };
  await page.getByTestId('perps-panel-add').click();
  await expect(page.getByTestId('perps-gallery')).toBeVisible();
  await shot('gallery');
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-depth').getByTestId('perps-book-row').first()).toBeVisible();
  await shot('trade-ladder');
  await boxes();

  // The ladder, dragged by its row to the start side of the chart.
  const name = await page.getByTestId('perps-depth').locator('.pd-panel-head .color-chip').boundingBox();
  const chart = await page.getByTestId('perps-chart').boundingBox();
  await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
  await page.mouse.down();
  await page.mouse.move(chart.x + 30, chart.y + chart.height / 2, { steps: 5 });
  await expect(page.locator('.pd-slot[data-drop="start"]')).toHaveCount(1);
  await shot('drag');
  await page.mouse.up();
  const after = await boxes();
  const at = (id) => after.find((one) => one.id === id);
  expect(at('perps-depth').x + at('perps-depth').width).toBeLessThanOrEqual(at('perps-chart').x + 1);
  expect(Math.abs(at('perps-depth').y - at('perps-chart').y)).toBeLessThanOrEqual(1);

  // Its menu removes it with a real click: the press on the menu is not a drag of the row it opened from (issue 12872).
  await page.getByTestId('perps-depth').getByRole('button', { name: 'Panel menu' }).click();
  await page.getByTestId('perps-depth-remove').click();
  await expect(page.getByTestId('perps-depth')).toHaveCount(0);

  // From scratch: the gallery opens by itself, and each panel picked closes it, so it opens again for the next.
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scratch').click();
  for (const type of ['chart', 'watchlist', 'orders', 'tape', 'account']) {
    if (type !== 'chart') await page.getByTestId('perps-panel-add').click();
    await page.getByTestId(`perps-gallery-${type}`).click();
    await expect(page.getByTestId('perps-gallery')).toHaveCount(0);
  }
  expect(await boxes()).toHaveLength(6);
  await shot('scratch-all');
});

// On a 390x844 phone (issue 12724): the top bar's keys (Add panel, alerts, settings, full screen) and the venue's state
// share one row inside the window with none overlapping another, and Add panel keeps its spoken name.
test('desk at 390x844: the bar’s menu holds the venue state and Add panel, its keys on one row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const add = page.getByTestId('perps-panel-add');
  const state = page.getByTestId('perps-market-status');
  await expect(state).toBeHidden();
  await page.getByTestId('perps-bar-more').click();
  await expect(add).toBeVisible();
  await expect(add).toHaveAccessibleName('Add panel');
  await expect(state).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/bar-phone-390.png` });

  const row = await page.getByTestId('perps-bar').evaluate((bar) => {
    const keys = bar.querySelector('.topbar-right');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const items = [...keys.querySelectorAll('button')].map((el) => ({
      id: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent.trim(),
      ...box(el),
    }));
    return {
      bar: box(bar),
      add: box(bar.querySelector('[data-testid="perps-panel-add"]')),
      state: box(bar.querySelector('[data-testid="perps-market-status"]')),
      items,
    };
  });

  const middle = (b) => (b.top + b.bottom) / 2;
  expect(row.items.length, `expected top-bar keys: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(4);
  expect(row.add.width, `Add panel keeps a tappable width: ${JSON.stringify(row.add)}`).toBeGreaterThanOrEqual(24);
  expect(row.add.height, `Add panel keeps a tappable height: ${JSON.stringify(row.add)}`).toBeGreaterThanOrEqual(24);
  for (const item of row.items) {
    expect(Math.abs(middle(item) - middle(row.add)), `${item.id} on the same row as Add panel: ${JSON.stringify(row)}`).toBeLessThanOrEqual(
      4,
    );
    expect(item.left, `${item.id} starts inside the window: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(-0.5);
    expect(item.right, `${item.id} ends inside the window: ${JSON.stringify(row)}`).toBeLessThanOrEqual(390.5);
  }
  expect(row.state.left, 'the venue state starts inside the window').toBeGreaterThanOrEqual(-0.5);
  expect(row.state.right, 'the venue state ends inside the window').toBeLessThanOrEqual(390.5);
  for (let i = 1; i < row.items.length; i += 1) {
    expect(row.items[i].left, `${row.items[i].id} starts after ${row.items[i - 1].id}: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(
      row.items[i - 1].right - 0.5,
    );
  }

  await add.click();
  const gallery = page.getByTestId('perps-gallery');
  await expect(gallery).toBeVisible();
  const galleryBox = await gallery.boundingBox();
  expect(galleryBox, 'panel gallery has a box').not.toBeNull();
  expect(galleryBox.x, `panel gallery starts inside the window: ${JSON.stringify(galleryBox)}`).toBeGreaterThanOrEqual(-0.5);
  expect(galleryBox.x + galleryBox.width, `panel gallery ends inside the window: ${JSON.stringify(galleryBox)}`).toBeLessThanOrEqual(390.5);
});

// The beta's closing question on the perp desk (issue 12928), at a laptop's and a phone's size. The seeded trader's
// fills are first answered without the one that closed a trade (its realised P&L set), so the desk does not ask; the page
// is scrolled to its foot, as a phone's is after closing a trade; then the closing fill arrives with the next read. The
// question then shows whole inside the window with nothing scrolled by the test, on none of the order controls, and its
// answer is pressed and kept; Not now puts it away for the visit. The beta's build gives the app its room list
// (beta-volt.ts reads __BETA_VOLT_ROOMS__, a global when no build defines it), so it is given here at run time; the beta
// front's answer path (tooling/beta/beta-front.mjs) is a double holding one answer.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: after a closed trade the beta's question shows on screen, off the order controls, and takes an answer`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      window.__BETA_VOLT_ROOMS__ = [];
    });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    let closed = false;
    await page.route(/\/api\/v1\/venue\/fills/, (route) => {
      const answer = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
      const json = structuredClone(answer.json);
      if (!closed) json.value = json.value.filter((fill) => fill.realisedPnl === null);
      return route.fulfill({ status: answer.status ?? 200, json });
    });
    let kept = { answer: null };
    const sent = [];
    await page.route('**/__beta/answer', (route) => {
      const r = route.request();
      if (r.method() === 'POST') {
        sent.push(r.postDataJSON());
        kept = { ...sent.at(-1), at: new Date(DEMO_NOW).toISOString() };
      }
      return route.fulfill({ json: kept });
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    const card = page.getByTestId('beta-move-question');
    // Opening fills alone: no trade closed yet, so nothing is asked.
    await expect(page.getByTestId('perps-blotter')).toBeAttached();
    await expect(card).toHaveCount(0);

    // Where the tester left the page when the trade closed: its foot (a computer's desk never scrolls).
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolledTo = await page.evaluate(() => window.scrollY);
    closed = true;
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByRole('heading', { name: 'Would you move your trading here?' })).toBeVisible();
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));

    // The whole card inside the window, with no scroll by the tester.
    const box = await card.boundingBox();
    const where = JSON.stringify({ box, scrolledTo });
    expect(box.y, where).toBeGreaterThanOrEqual(-0.5);
    expect(box.y + box.height, where).toBeLessThanOrEqual(height + 0.5);
    expect(box.x, where).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, where).toBeLessThanOrEqual(width + 0.5);
    // On no order control: the ticket, the book's Long and Short, the phone's Long and Short bar, each wherever it is drawn.
    const controls = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-testid="perps-ticket"], [data-testid="venue-phone-bar"], [data-testid="perps-book-long"], [data-testid="perps-book-short"]',
        ),
      ].map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute('data-testid'), x: r.x, y: r.y, width: r.width, height: r.height };
      }),
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const c of controls) {
      const across = Math.min(box.x + box.width, c.x + c.width) - Math.max(box.x, c.x);
      const down = Math.min(box.y + box.height, c.y + c.height) - Math.max(box.y, c.y);
      expect(across > 1 && down > 1, `the question on ${c.id}: ${JSON.stringify({ box, c })}`).toBe(false);
    }
    // At a computer the chart still draws a whole plot under it.
    if (width >= 1024) {
      const plot = await page.getByTestId('perps-chart').getByTestId('pc-host').boundingBox();
      expect(plot?.height ?? 0).toBeGreaterThanOrEqual(LEAST_PLOT);
    }
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/beta-question-${width}.png` });

    // Pressed where it shows: a real click on Not yet, the why typed, then Send answer, each one a hit test of its own.
    await card.getByRole('button', { name: 'Not yet', exact: true }).click({ timeout: 5_000 });
    await card.getByRole('textbox').fill(`TEST fit ${width}`);
    await card.getByRole('button', { name: 'Send answer', exact: true }).click({ timeout: 5_000 });
    await expect(card.getByTestId('beta-move-done')).toHaveAttribute('data-answer', 'not-yet');
    expect(sent).toEqual([{ answer: 'not-yet', why: `TEST fit ${width}` }]);

    // Not now puts it away, and it stays away for the visit.
    await card.getByRole('button', { name: 'Not now', exact: true }).click({ timeout: 5_000 });
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('perps-blotter')).toBeAttached({ timeout: 15_000 });
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    await expect(card).toHaveCount(0);
  });
}

/** The desk on the demo world at a window size, its wallet connected and its panels drawn. */
async function openDesk(page, width, height, answers = async () => {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await answers();
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

// Issue 12846: the chart comes first on a phone, under one row of keys, and the ticket opens over the desk.
test('desk at 390x844: one row of keys, then the chart, the positions and orders, the account and the markets; Short opens the ticket over them', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const top = async (id) => (await page.getByTestId(id).first().boundingBox()).y;
  await expect(page.getByTestId('tb')).toHaveCount(0);
  expect((await page.getByTestId('perps-bar').boundingBox()).height).toBeLessThanOrEqual(56);
  expect(await top('pc-host'), 'the candles start in the first screen').toBeLessThan(500);
  const order = ['perps-bar', 'perps-chart', 'perps-blotter', 'perps-orders', 'perps-ticket', 'perps-account', 'perps-markets'];
  const tops = await Promise.all(order.map(top));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));

  await page.getByTestId('perps-chart-short').click();
  const ticket = page.getByTestId('perps-floating-ticket');
  await expect(ticket).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY), 'the page stays where it was').toBe(0);
  await expect(ticket.locator('[data-lit-part="sides"] button[aria-pressed="true"]')).toHaveText('Short');
  await ticket.getByRole('button', { name: 'Close order ticket' }).click();
  await expect(ticket).toHaveCount(0);
});

// Issue 12846: at 1440 the chart fills its panel and each table's TEST mark ends its title's line; wider, the book opens.
test('desk at 1440x900 and 1710x985: the chart fills its panel until the book fits too, and both tables start under their titles', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const chart = page.getByTestId('perps-chart');
  const book = chart.getByTestId('venue-book-tape');
  await expect(book).toBeHidden();
  expect((await chart.getByTestId('pc-host').boundingBox()).width).toBeGreaterThanOrEqual((await chart.boundingBox()).width - 2);
  const middle = async (part) => {
    const box = await part.boundingBox();
    return box.y + box.height / 2;
  };
  for (const [id, title] of [
    ['perps-orders', page.getByTestId('perps-orders').locator('.widget-title')],
    ['perps-blotter', page.getByTestId('perps-blotter').getByRole('button', { name: 'Positions', exact: true })],
  ]) {
    const panel = page.getByTestId(id);
    const mark = panel.getByTestId('venue-test').first();
    await expect(mark).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await middle(mark)) - (await middle(title))), `${id}: the mark is on the title's line`).toBeLessThanOrEqual(6);
    const head = await panel.locator('thead').first().boundingBox();
    expect(head.y - (await panel.boundingBox()).y, `${id}: where its table starts`).toBeLessThanOrEqual(112);
  }

  await page.setViewportSize({ width: 1710, height: 985 });
  await expect(book).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Layouts' });
  await expect(tabs.getByRole('button', { name: 'Options', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await tabs.evaluate((strip) => strip.scrollWidth - strip.clientWidth), 'every layout shows whole').toBeLessThanOrEqual(0);
});

// Issue 12827: parts of the desk that were cut or cramped at a 1440x900 computer.
test('desk at 1440x900: the book’s tabs, side keys and foot, and the markets’ figures, are whole', async ({ page }) => {
  await openDesk(page, 1440, 900);
  // At this width the book starts closed, so the chart fills its panel; its key opens it.
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();

  // Both tabs show whole above the book, and the foot's zoom keys inside the window.
  for (const name of ['Order book', 'Last trades']) {
    const tab = column.getByRole('tab', { name });
    const cut = await tab.evaluate((el) => el.parentElement.clientHeight < el.offsetHeight);
    expect(cut, `${name} is cut`).toBe(false);
  }
  await expect(column.getByTestId('perps-book-zoom-in')).toBeInViewport({ ratio: 1 });

  // Each side key has room on both sides of its word.
  for (const id of ['perps-book-long', 'perps-book-short']) {
    const room = await column.getByTestId(id).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return (el.getBoundingClientRect().width - range.getBoundingClientRect().width) / 2;
    });
    expect(room, id).toBeGreaterThanOrEqual(4);
  }

  // No figure in the markets list is cut by the panel's edge: each is whole inside it or wholly past it.
  const cut = await page.getByTestId('venue-contract-list').evaluate((list) => {
    const edge = list.getBoundingClientRect().right;
    return [...list.querySelectorAll('th, tbody td')]
      .map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const { left, right } = range.getBoundingClientRect();
        return { text: cell.textContent.trim(), left, right };
      })
      .filter(({ text, left, right }) => text && left < edge - 0.5 && right > edge + 0.5);
  });
  expect(cut).toEqual([]);
});

test('desk at 1440x900: one turn of the wheel over the last column rests on the whole order ticket, and one back on the panels above', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const ticket = page.getByTestId('perps-ticket');
  const turn = async (over, by) => {
    const head = await page.getByTestId(over).locator('header').first().boundingBox();
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
    await page.mouse.wheel(0, by);
  };
  await turn('perps-blotter', 100);
  await expect(ticket).toBeInViewport({ ratio: 0.99 });
  await turn('perps-ticket', -100);
  await expect(page.getByTestId('perps-orders')).toBeInViewport({ ratio: 0.99 });
  await expect(ticket).not.toBeInViewport();
});

test('desk at 390x844: one open order’s names are drawn once, and no Long and Short bar is pinned over the dock', async ({ page }) => {
  await openDesk(page, 390, 844, () =>
    page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ status: answer.status, json: { ...answer.json, value: answer.json.value.slice(0, 1) } });
    }),
  );
  const blotter = page.getByTestId('perps-blotter');
  await blotter.getByText('Open orders', { exact: true }).click();
  await expect(blotter.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(1);
  const names = await blotter.locator('thead').first().boundingBox();
  expect(names?.height ?? 0, 'the column names above the one order').toBeLessThanOrEqual(1);

  // The desk's one Long and Short is the book's, in the page: nothing is pinned above the dock for text to show around.
  await expect(page.getByTestId('venue-phone-bar')).toHaveCount(0);
});

// On a 390x844 phone (issue 12911): one Long and one Short. The book starts closed there (issue 12846), so they are the
// chart's; with the book open they are the book's, with its size. No bar is pinned over the page's foot. The one pair
// works: Long brings the ticket up on the long side.
test('desk at 390x844: one Long and Short bar shows, the chart’s or with the book open the book’s, and each brings the ticket up', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const bars = () =>
    page.evaluate(() =>
      ['perps-chart-long', 'perps-chart-short', 'perps-book-long', 'perps-book-short', 'venue-phone-bar'].filter((id) => {
        const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0;
      }),
    );
  const ticket = page.getByTestId('perps-ticket');
  const bringsTicket = async (id) => {
    await page.getByTestId(id).click();
    await expect(ticket).toBeInViewport();
    await expect(ticket.getByRole('button', { name: /^Review long/ })).toBeVisible();
  };
  await expect.poll(bars).toEqual(['perps-chart-long', 'perps-chart-short']);
  await bringsTicket('perps-chart-long');
  await page.getByRole('button', { name: 'Close order ticket' }).click();
  await page.getByTestId('venue-book-tape-toggle').click();
  await expect.poll(bars).toEqual(['perps-book-long', 'perps-book-short']);
  await bringsTicket('perps-book-long');
});

// On a 390x844 phone (issue 12911): the shown layout's tab lies whole inside the layout strip: after a switch to the
// last layout, and when the desk opens again on it, with nothing scrolled by hand.
test('desk at 390x844: the shown layout’s tab is whole in the strip after a switch and when the desk opens on it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.locator('[aria-current="true"]')).toHaveCount(1);
  const shown = () =>
    layouts.evaluate((strip) => {
      const tab = strip.querySelector('[aria-current="true"]').parentElement.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      return {
        name: strip.querySelector('[aria-current="true"]').textContent,
        whole: tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5,
      };
    });
  const tabs = await layouts.locator('.tab-main').allTextContents();
  const last = tabs.at(-1);
  expect(tabs.length).toBeGreaterThan(2);
  // The last layout, by its key (Alt and its number), so nothing scrolls the strip but the desk.
  await page.mouse.click(5, 400);
  await page.keyboard.press(`Alt+Digit${tabs.length}`);
  await expect.poll(shown, { timeout: 10_000 }).toEqual({ name: last, whole: true });
  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect.poll(shown, { timeout: 10_000 }).toEqual({ name: last, whole: true });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/shown-tab-390.png` });
});

// At a 1440x900 computer with many layouts (issue 12911): each new layout's tab shows whole in the strip as it opens.
test('desk at 1440x900: each new layout opens with its tab whole in the strip', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  const seen = () =>
    layouts.evaluate((strip) => {
      const tab = strip.querySelector('[aria-current="true"]').parentElement.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      return {
        count: strip.querySelectorAll('.tab-main').length,
        more: strip.scrollWidth > strip.clientWidth,
        whole: tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5,
      };
    });
  const start = (await seen()).count;
  for (let n = 1; n <= 8; n += 1) {
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scratch').click();
    await expect.poll(seen, { timeout: 10_000 }).toMatchObject({ count: start + n, whole: true });
  }
  // The strip did run past its edge, so the check above saw a tab that had to be brought into view.
  expect((await seen()).more).toBe(true);
});

// The desk's watchlist and indicator panes at the two computer sizes the beta is used at.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: a watchlist is named, a second one added and renamed, and a row's menu puts a market on it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await routeDeskSettings(page, 'trade.watchlists', [
      { id: 'majors', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP'] }] },
    ]);
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    const panel = page.getByTestId('perps-watchlist');
    const title = panel.getByTestId('perps-watchlist-switch');

    await title.click();
    await panel.getByTestId('perps-watchlist-new').click();
    await panel.getByLabel('List name').fill('TEST Alts');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(title).toHaveText('TEST Alts');

    await title.click();
    await panel.getByTestId('perps-watchlist-rename').click();
    await expect(panel.getByLabel('List name')).toHaveValue('TEST Alts');
    await panel.getByLabel('List name').fill('TEST Core');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(title).toHaveText('TEST Core');
    await title.click();
    await expect(page.getByRole('menuitemradio')).toHaveText(['Perpetuals', 'Majors', 'TEST Core']);
    await page.getByRole('menuitemradio', { name: 'Perpetuals' }).click();

    const row = panel.locator('tbody tr[data-symbol="BTC-PERP"]');
    const more = row.getByRole('button', { name: 'More for BTC-PERP' });
    await row.hover();
    await expect(more).toBeInViewport();
    await more.click();
    await expect(page.getByRole('menuitem')).toHaveText(['Add to Majors', 'Add to TEST Core']);
    await page.getByRole('menuitem', { name: 'Add to TEST Core' }).click();
    await title.click();
    await page.getByRole('menuitemradio', { name: 'TEST Core' }).click();
    await expect
      .poll(() => panel.locator('tbody tr[data-symbol]').evaluateAll((all) => all.map((r) => r.dataset.symbol)))
      .toEqual(['BTC-PERP']);
  });

  test(`desk at ${width}x${height}: an indicator's pane carries its name and its value`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await routeDeskSettings(page);
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    const chart = page.getByTestId('perps-chart');
    await chart.getByTestId('perps-chart-studies').click();
    await page.locator('[data-action="add-indicator"]').click();
    await page.getByRole('button', { name: 'Add Relative Strength Index' }).click();
    await page.keyboard.press('Escape');

    // The only pane: the desk's chart draws its own volume.
    await expect(chart.locator('.st-pane-label .st-pane-label-name')).toHaveText(['RSI 14']);
    const label = chart.locator('.st-pane-label').filter({ hasText: 'RSI 14' });
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/pane-labels-${width}.png` });
    await expect(label.locator('.st-pane-label-value')).toHaveText(/^\d+(\.\d+)?$/);
    // The label sits at the top of the indicator's own pane, under the price pane, inside the chart.
    const at = await label.evaluate((el) => {
      const host = el.closest('.st-pane-labels').parentElement.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { top: r.top - host.top, bottom: r.bottom - host.top, height: host.height };
    });
    expect(at.top, JSON.stringify(at)).toBeGreaterThan(at.height / 3);
    expect(at.bottom, JSON.stringify(at)).toBeLessThanOrEqual(at.height);
  });
}

// The new desk at the two computer sizes the beta is used at: one day's change, open orders' keys, a small scanner, the minimum.
const DESK_SIZES = [
  [1710, 985],
  [1440, 900],
];
async function prepareDesk(page, width, height) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
}
async function deskReady(page) {
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}
/** The recording lists no perpetual's ticker: this TEST one gives BTC-PERP a day's move, as the venue publishes it. */
async function routeDayTicker(page) {
  await page.route('**/api/v1/venue/tickers*', async (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    const body = structuredClone(answer.json);
    body.value = {
      ...body.value,
      'BTC-PERP': {
        symbol: 'BTC-PERP',
        last: null,
        high: null,
        low: null,
        baseVolume: null,
        quoteVolume: null,
        bid: null,
        ask: null,
        spread: null,
        mark: '58847',
        change: '-3813',
        changePct: '-0.0608',
      },
    };
    await route.fulfill({ status: answer.status ?? 200, json: body });
  });
}

/** `inner` lies whole inside `outer`, across. */
const across = (inner, outer) => inner.x >= outer.x - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5;

for (const [width, height] of DESK_SIZES) {
  test(`desk at ${width}x${height}: the chart head and the markets list show one 24h change for a market, named 24h`, async ({ page }) => {
    await prepareDesk(page, width, height);
    await routeDayTicker(page);
    await deskReady(page);
    const head = page.getByTestId('perps-chart').getByTestId('perps-chart-change');
    await expect(head).toHaveText('−3,813 (−6.08%) 24h');
    const row = page.getByTestId('perps-watchlist').locator('[data-symbol="BTC-PERP"]');
    await expect(row).toContainText('−3,813');
    await expect(row).toContainText('−6.08%');
    const columns = page.getByTestId('perps-watchlist').getByRole('columnheader');
    await expect(columns.filter({ hasText: /^24h chg$/ })).toHaveCount(1);
    await expect(columns.filter({ hasText: /^24h %$/ })).toHaveCount(1);
  });

  test(`desk at ${width}x${height}: each open order's Edit and Cancel show inside the positions panel`, async ({ page }) => {
    await prepareDesk(page, width, height);
    await deskReady(page);
    const panel = page.getByTestId('perps-frame').locator('[data-type="positions"]');
    await panel.getByText('Open orders', { exact: true }).click();
    const orders = panel.getByTestId('venue-open-orders');
    await expect(orders.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(3);
    const box = await panel.boundingBox();
    for (const key of [
      ...(await orders.getByRole('button', { name: /^Edit order/ }).all()),
      ...(await orders.getByRole('button', { name: 'Cancel', exact: true }).all()),
    ]) {
      const at = await key.boundingBox();
      expect(across(at, box), `${await key.textContent()} at ${JSON.stringify(at)} inside ${JSON.stringify(box)}`).toBe(true);
      // Nothing is drawn over the key: a press lands on it.
      const top = await key.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      expect(top, `${await key.textContent()} is the topmost thing at its middle`).toBe(true);
    }
  });

  test(`desk at ${width}x${height}: a scanner added into a small slot keeps its title clear of its text`, async ({ page }) => {
    await prepareDesk(page, width, height);
    await deskReady(page);
    await page.getByTestId('perps-panel-add').click();
    await page.getByTestId('perps-gallery-scanner').click();
    await page.keyboard.press('Escape');
    const scan = page.getByTestId('perps-scan');
    await expect(scan.locator('.scan-empty')).toBeVisible();
    const { title, parts } = await scan.evaluate((el) => {
      const box = (n) => {
        const r = n.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      const empty = el.querySelector('.scan-empty');
      return { title: box(el.querySelector('.scan-title')), parts: [...empty.children].map(box) };
    });
    // Each part of the empty state starts below the title, never risen under it.
    for (const part of parts) expect(part.top, JSON.stringify({ title, part })).toBeGreaterThanOrEqual(title.bottom - 0.5);
  });

  test(`desk at ${width}x${height}: a book price too small for the venue's minimum says so on the ticket, before any review`, async ({
    page,
  }) => {
    await prepareDesk(page, width, height);
    await deskReady(page);
    if (width === 1440) await page.getByTestId('venue-book-tape-toggle').click();
    const ask = page.getByTestId('perps-book-row').filter({ hasText: '58,878' }).first();
    await ask.getByRole('button').first().click();
    const ticket = page
      .getByRole('dialog', { name: /Order ticket/ })
      .or(page.getByTestId('perps-ticket'))
      .first();
    // 0.00001 BTC at 58,878 is 0.58878 USDC; the venue's smallest order is 10 USDC, 17 lots here.
    await expect(ticket.getByTestId('venue-ticket-below-minimum')).toHaveText(
      'Under the venue’s smallest order: 0.00017 BTC, which is 10.00926 USDC at this price.',
    );
  });
}

// At a 1440 window the chart shares its panel with the book and the recent orders take a quarter of the width: the chart
// footer's ranges, interval and Auto-scale lie whole inside the chart's own column, none cut or running into the book,
// and the recent orders' Market, Status, Side, Type, Amount and Filled headers and the Filled figures lie whole inside
// their panel with nothing scrolled.
test('desk at 1440x900: the chart footer and the recent orders up to Filled lie whole inside their panels', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  await expect(chart.locator('.chart-footer')).toBeVisible();
  const footer = await chart.evaluate((panel) => {
    const column = panel.querySelector('.pdc-main').getBoundingClientRect();
    const row = panel.querySelector('.chart-footer');
    const parts = [...row.children]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const box = el.getBoundingClientRect();
        return { text: el.textContent.trim(), left: box.left, right: box.right, cut: el.scrollWidth > el.clientWidth + 1 };
      });
    return { start: column.left, end: column.right, spill: row.scrollWidth - row.clientWidth, parts };
  });
  expect(footer.spill, JSON.stringify(footer)).toBeLessThanOrEqual(0);
  const autoscale = footer.parts.find((part) => part.text.includes('Auto-scale'));
  expect(autoscale, JSON.stringify(footer)).toBeTruthy();
  for (const part of footer.parts) {
    expect(part.cut, `${part.text} cut: ${JSON.stringify(footer)}`).toBe(false);
    expect(part.left, `${part.text}: ${JSON.stringify(footer)}`).toBeGreaterThanOrEqual(footer.start - 0.5);
    expect(part.right, `${part.text}: ${JSON.stringify(footer)}`).toBeLessThanOrEqual(footer.end + 0.5);
  }

  const orders = page.getByTestId('perps-recent-orders');
  await expect(orders.locator('tbody tr').first()).toBeVisible();
  const table = await orders.evaluate((panel) => {
    const region = panel.querySelector('.lt-table-scroll');
    const edge = region.getBoundingClientRect();
    const heads = [...region.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    const filled = heads.findIndex((text) => text.startsWith('Filled'));
    const ends = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return Math.max(cell.getBoundingClientRect().right, range.getBoundingClientRect().right);
    };
    return {
      scrolled: region.scrollLeft,
      end: edge.right,
      heads: [...region.querySelectorAll('thead th')].slice(0, filled + 1).map((th) => ({ text: th.textContent.trim(), end: ends(th) })),
      filled: [...region.querySelectorAll('tbody tr')].map((tr) => ends(tr.children[filled])),
    };
  });
  expect(table.scrolled).toBe(0);
  expect(table.heads.map((head) => head.text)).toEqual(['Market', 'Status', 'Side', 'Type', 'Amount', 'Filled']);
  for (const head of table.heads) expect(head.end, `${head.text}: ${JSON.stringify(table)}`).toBeLessThanOrEqual(table.end + 0.5);
  expect(table.filled.length).toBeGreaterThan(0);
  for (const end of table.filled) expect(end, `a Filled figure: ${JSON.stringify(table)}`).toBeLessThanOrEqual(table.end + 0.5);
});

// The order ticket warns before Review when an order costs more margin than the account has free, at the two computer
// sizes the redesign is drawn at: too big shows the warning and its Add money link in view with Review held; an order the
// free margin covers, an order that only reduces, and an account whose balance could not be read show none.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the order ticket warns of short margin before Review, and only then`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    // TEST: 100 USDC of free perp margin, so a 1 BTC order is far past it and a 0.01 BTC one well inside.
    let unread = false;
    await page.route(/\/api\/v1\/venue\/balances(\?|$)/, (route) => {
      const r = route.request();
      if (unread) return route.fulfill({ status: 503, json: { code: 'venue.unavailable', message: 'The venue did not answer.' } });
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const value = answer.json.value.map((b) => (b.asset === 'USDC-PERP' ? { ...b, free: '100', total: '100' } : b));
      return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
    });
    // TEST: the wallet signs each order, so Review is open without a trading session, and BTC-PERP publishes its fees, so
    // the order's whole cost (margin plus the opening fee) and the free margin are known.
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
    await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      // The venue names the balance that backs a perpetual's margin, as the venue adapters do; the recording predates it.
      const fees = { marginBalance: 'USDC-PERP', makerFeeBps: { known: true, value: '1' }, takerFeeBps: { known: true, value: '3' } };
      const value = answer.json.value.map((m) => (m.symbol === 'BTC-PERP' ? { ...m, ...fees } : m));
      return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const ticket = page.getByTestId('perps-ticket');
    const short = ticket.getByTestId('venue-margin-short');
    const review = ticket.getByRole('button', { name: 'Review long' });
    const size = ticket.getByRole('textbox', { name: /^Size/ });
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');

    // Too big: the warning names what is missing and offers Add money, in view, and Review waits.
    await size.fill('1');
    await expect(short).toBeVisible();
    await short.scrollIntoViewIfNeeded();
    await expect(short).toBeInViewport({ ratio: 1 });
    await expect(short).toContainText(/Not enough margin for this order: it needs .+ more\./);
    await expect(short.getByRole('link', { name: 'Add money' })).toHaveAttribute('href', '/trade/account');
    await expect(review).toBeDisabled();

    // Reduce-only: the order adds no margin, so nothing is held.
    const reduceOnly = ticket.getByRole('checkbox', { name: 'Reduce-only' });
    await reduceOnly.click();
    await expect(short).toHaveCount(0);
    await reduceOnly.click();
    await expect(short).toBeVisible();

    // Just affordable: the free margin covers it.
    await size.fill('0.01');
    await expect(short).toHaveCount(0);
    await expect(review).toBeEnabled();

    // The balance unread: an unknown is never read as zero, so the same too-big order is not held on it.
    unread = true;
    await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
    await size.fill('1');
    await expect(review).toBeEnabled();
    await expect(short).toHaveCount(0);
  });
}

// Issue 13015: the settings menu, the settings and shortcuts dialogs, the panel gallery, the new-layout chooser, the
// alerts and the chart's indicators and interval menus measure as the redesign's screens (S04-S12, C18, C21; px at the
// redesign's 1710x985, the same at 1440), and nothing in them is cut, on a computer or a phone.

/** What inside `root` is cut: a box that clips its content, or the root itself out of the window. */
async function cutIn(root) {
  return root.evaluate((el) => {
    const cut = [];
    const r = el.getBoundingClientRect();
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
      cut.push(`${el.className} out of the window: ${JSON.stringify(r)}`);
    for (const one of [el, ...el.querySelectorAll('*')]) {
      // A word kept only for a screen reader is meant to be clipped.
      if (!one.getClientRects().length || one.closest('.lit-sr')) continue;
      const style = getComputedStyle(one);
      if (style.overflowX !== 'visible' && style.overflowX !== 'auto' && one.scrollWidth > one.clientWidth + 1)
        cut.push(`${one.tagName}.${one.className} "${one.textContent.slice(0, 30)}" cut across`);
      if (style.textOverflow === 'ellipsis' && one.scrollWidth > one.clientWidth + 1) cut.push(`${one.textContent} ends in an ellipsis`);
    }
    return cut;
  });
}
const boxOf = (locator) => locator.evaluate((el) => JSON.parse(JSON.stringify(el.getBoundingClientRect())));
const styleOf = (locator, ...props) =>
  locator.evaluate((el, names) => {
    const style = getComputedStyle(el);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, props);
/** A style's lengths in whole px (a rem size computes to a hair off: 7.9996px), its other values as they are. */
const sized = async (locator, ...props) =>
  Object.fromEntries(
    Object.entries(await styleOf(locator, ...props)).map(([name, value]) => [
      name,
      /^[\d.]+px$/.test(value) ? `${Math.round(parseFloat(value))}px` : value,
    ]),
  );

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the settings menu, settings and shortcuts are the redesign's (S04-S08), nothing cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskSettings(page));
    const key = page.getByTestId('perps-settings-key');
    await key.click();
    const menu = page.locator('.lt-menu').filter({ has: page.getByTestId('perps-menu-settings') });
    await expect(menu).toBeVisible();
    // S04: glass with no edge, 4 under its key with their end edges lined up; rows 36; its switch 32 by 16.
    const [keyBox, menuBox] = [await boxOf(key), await boxOf(menu)];
    expect(menuBox.top - keyBox.bottom).toBeCloseTo(4, 0);
    expect(Math.abs(menuBox.right - keyBox.right)).toBeLessThanOrEqual(1);
    expect(await sized(menu, 'border-top-color', 'backdrop-filter', 'border-top-left-radius')).toMatchObject({
      'border-top-color': 'rgba(0, 0, 0, 0)',
      'border-top-left-radius': '8px',
    });
    expect((await sized(menu, 'backdrop-filter'))['backdrop-filter']).toContain('blur');
    expect((await boxOf(page.getByTestId('perps-menu-settings'))).height).toBeCloseTo(36, 0);
    const toggle = (await boxOf(menu.locator('.lt-menu-switch'))) ?? {};
    expect([Math.round(toggle.width), Math.round(toggle.height)]).toEqual([32, 16]);
    expect(await cutIn(menu)).toEqual([]);

    // S05: the dialog 154 from the top, glass, radius 8; its head 36, its title 13/700; its page list 144 wide, items 96
    // by 24, its group heads at the list's edge; the theme list as wide as its column; Reset 32 tall.
    await page.getByTestId('perps-menu-settings').click();
    const dialog = page.getByTestId('perps-settings');
    await expect(page.getByTestId('perps-settings-display')).toBeVisible();
    const box = await boxOf(dialog);
    expect(box.top).toBeCloseTo(154, 0);
    expect(await sized(dialog, 'border-top-color', 'border-top-left-radius')).toEqual({
      'border-top-color': 'rgba(0, 0, 0, 0)',
      'border-top-left-radius': '8px',
    });
    expect((await boxOf(dialog.locator('.lt-sheet-head'))).height).toBeCloseTo(36, 0);
    expect(await sized(dialog.locator('.lt-sheet-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    const nav = dialog.locator('.lo-settings-nav');
    expect((await boxOf(nav)).width).toBeCloseTo(144, 0);
    const item = await boxOf(page.getByTestId('perps-settings-tab-display'));
    expect([Math.round(item.width), Math.round(item.height)]).toEqual([96, 24]);
    expect((await boxOf(nav.locator('.lo-nav-head').first())).left).toBeCloseTo(item.left, 0);
    const content = await boxOf(dialog.locator('.lo-settings-content'));
    const theme = await boxOf(page.getByTestId('perps-settings-display').locator('.lo-select-wrap'));
    expect(content.right - 24 - theme.right).toBeCloseTo(0, 0);
    expect((await boxOf(page.getByTestId('perps-settings-display-reset'))).height).toBeCloseTo(32, 0);
    // The accessible colours switch right after its words, not at the far edge.
    const accessible = page.getByTestId('perps-settings-accessible');
    const words = await boxOf(accessible.locator('.lo-row-label'));
    expect((await boxOf(accessible.locator('.lo-switch-track'))).left - words.right).toBeCloseTo(12, 0);
    expect(await cutIn(dialog)).toEqual([]);

    // S07: a tick box 18, a radio 16, the switch 32 by 16; each page whole.
    await page.getByTestId('perps-settings-tab-chart-display').click();
    await expect(page.getByTestId('perps-settings-chart-display')).toBeVisible();
    const tick = await boxOf(page.getByTestId('perps-settings-chart-candleBody'));
    expect([Math.round(tick.width), Math.round(tick.height)]).toEqual([18, 18]);
    const radio = await boxOf(page.getByTestId('perps-settings-chart-zoom-right'));
    expect([Math.round(radio.width), Math.round(radio.height)]).toEqual([16, 16]);
    const track = await boxOf(page.getByTestId('perps-settings-chart-gridLines').locator('.lo-switch-track'));
    expect([Math.round(track.width), Math.round(track.height)]).toEqual([32, 16]);
    for (const tab of ['chart-display', 'chart-price', 'chart-data', 'chart-trading', 'orders']) {
      await page.getByTestId(`perps-settings-tab-${tab}`).click();
      await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
      expect(await cutIn(dialog), tab).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // S08: 520 wide, its groups a rail down its start, rows 46, keys 28 tall at 13px with a 3px foot, at 180 from the words.
    await key.click();
    await page.getByTestId('perps-menu-shortcuts').click();
    const shortcuts = page.getByTestId('perps-shortcuts');
    await expect(shortcuts).toBeVisible();
    expect((await boxOf(shortcuts)).width).toBeCloseTo(520, 0);
    const rail = await boxOf(shortcuts.locator('[role="tablist"]'));
    const panel = await boxOf(shortcuts.locator('[role="tabpanel"]'));
    expect(rail.width).toBeCloseTo(120, 0);
    expect(rail.right).toBeLessThanOrEqual(panel.left + 0.5);
    const row = shortcuts.locator('.lo-kb-row').first();
    expect((await boxOf(row)).height).toBeCloseTo(46, 0);
    const kbd = row.locator('kbd').first();
    expect((await boxOf(kbd)).height).toBeCloseTo(28, 0);
    expect(await sized(kbd, 'font-size', 'border-bottom-width', 'background-color')).toEqual({
      'font-size': '13px',
      'border-bottom-width': '3px',
      'background-color': 'rgba(0, 0, 0, 0)',
    });
    expect((await boxOf(kbd)).left - (await boxOf(row.locator('dt'))).left).toBeCloseTo(180, 0);
    for (const tab of ['general', 'trading', 'chart']) {
      await page.getByTestId(`perps-shortcuts-tab-${tab}`).click();
      expect(await cutIn(shortcuts), tab).toEqual([]);
    }
  });

  test(`desk at ${width}x${height}: the gallery, the layouts, the alerts and the chart's menus are the redesign's (S09-S12, C18, C21), nothing cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    // S09: 4 under Add panel, their start edges lined up; cards radius 2, padding 16, titles 13/700.
    const add = page.getByTestId('perps-panel-add');
    await add.click();
    const gallery = page.getByTestId('perps-gallery');
    await expect(gallery).toBeVisible();
    const [addBox, galleryBox] = [await boxOf(add), await boxOf(gallery)];
    expect(galleryBox.top - addBox.bottom).toBeCloseTo(4, 0);
    expect(galleryBox.left).toBeCloseTo(addBox.left, 0);
    const card = gallery.locator('.lo-widget-card').first();
    expect(await sized(card, 'border-top-left-radius', 'padding-top', 'padding-left')).toEqual({
      'border-top-left-radius': '2px',
      'padding-top': '16px',
      'padding-left': '16px',
    });
    expect(await sized(card.locator('.lo-widget-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    expect(await cutIn(gallery)).toEqual([]);
    await add.click();
    await expect(gallery).toHaveCount(0);

    // S10: the new-layout chooser 332 wide, 4 under its key.
    const plus = page.getByTestId('perps-layout-add');
    await plus.click();
    const presets = page.getByTestId('perps-presets');
    await expect(presets).toBeVisible();
    const presetsBox = await boxOf(presets);
    expect(presetsBox.width).toBeCloseTo(332, 0);
    expect(presetsBox.top - (await boxOf(plus)).bottom).toBeCloseTo(4, 0);
    expect(await sized(presets.locator('.lo-preset-card').first(), 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '2px' });
    expect(await cutIn(presets)).toEqual([]);
    await plus.click();

    // S11, S12: the alerts 336 by 521 with a 40 head, glass with no edge; Add price alert 4 beside them, its head 40,
    // its fields 32 tall and 12 apart, a rule above its keys, which are 32 tall.
    await page.getByTestId('perps-alerts-bell').click();
    const alerts = page.locator('.lo-alerts');
    await expect(alerts).toBeVisible();
    const alertsBox = await boxOf(alerts);
    expect([Math.round(alertsBox.width), Math.round(alertsBox.height)]).toEqual([336, 521]);
    expect((await boxOf(alerts.locator('.lo-alerts-head'))).height).toBeCloseTo(40, 0);
    expect(await sized(alerts.locator('.lo-alerts-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    expect((await sized(alerts, 'border-top-color'))['border-top-color']).toBe('rgba(0, 0, 0, 0)');
    await page.getByTestId('perps-alerts-new').click();
    const modal = page.getByTestId('perps-alert-dialog');
    await expect(modal).toBeVisible();
    const modalBox = await boxOf(modal);
    expect(alertsBox.left - modalBox.right).toBeCloseTo(4, 0);
    expect((await boxOf(modal.locator('.lo-alert-head'))).height).toBeCloseTo(40, 0);
    const fields = await modal
      .locator('.pda-form > .lt-field')
      .evaluateAll((all) => all.map((f) => JSON.parse(JSON.stringify(f.getBoundingClientRect()))));
    for (const [one, next] of fields.slice(0, -1).map((f, i) => [f, fields[i + 1]])) expect(next.top - one.bottom).toBeCloseTo(12, 0);
    const box = await boxOf(modal.locator('.pda-price [data-part="box"]'));
    expect(box.height).toBeCloseTo(32, 0);
    expect((await sized(modal.locator('.lo-alert-foot'), 'border-top-width'))['border-top-width']).toBe('1px');
    expect((await boxOf(page.getByTestId('perps-alert-save'))).height).toBeCloseTo(32, 0);
    expect(await cutIn(modal)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await page.getByTestId('perps-alerts-bell').click();
    await expect(alerts).toHaveCount(0);

    // C18: the indicators 352 by 400, a 47 head, its title 13/700, its rows at 13/400.
    const chart = page.getByTestId('perps-chart').first();
    await chart.getByTestId('perps-chart-studies').click();
    const studies = page.getByTestId('perps-fly-studies');
    await expect(studies).toBeVisible();
    const studiesBox = await boxOf(studies);
    expect([Math.round(studiesBox.width), Math.round(studiesBox.height)]).toEqual([352, 400]);
    expect((await boxOf(studies.locator('.lo-fly-head'))).height).toBeCloseTo(47, 0);
    expect(await sized(studies.locator('.lo-fly-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    expect(await sized(studies.locator('.lo-fly-row').first(), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '400',
    });
    expect(await cutIn(studies)).toEqual([]);
    await page.keyboard.press('Escape');

    // C21: the interval menu 230 wide, glass with no edge, radius 8, its items 32 apart at 13px.
    await chart.getByTestId('perps-chart-interval').click();
    const intervals = page.locator('.cc-interval-menu');
    await expect(intervals).toBeVisible();
    expect((await boxOf(intervals)).width).toBeCloseTo(230, 0);
    expect(await sized(intervals, 'border-top-color', 'border-top-left-radius')).toEqual({
      'border-top-color': 'rgba(0, 0, 0, 0)',
      'border-top-left-radius': '8px',
    });
    const option = intervals.locator('.cc-interval-option').first();
    expect((await boxOf(option)).height).toBeCloseTo(32, 0);
    expect((await sized(option, 'font-size'))['font-size']).toBe('13px');
    expect(await cutIn(intervals)).toEqual([]);
  });
}

test('desk at 390x844: the settings, the shortcuts, the gallery, the layouts and the alerts lie whole in the window, nothing cut', async ({
  page,
}) => {
  await openDesk(page, 390, 844, () => routeDeskSettings(page));
  const more = page.getByTestId('perps-bar-more');
  await more.click();
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  const dialog = page.getByTestId('perps-settings');
  for (const tab of ['display', 'orders', 'chart-display', 'chart-price', 'chart-data', 'chart-trading']) {
    await page.getByTestId(`perps-settings-tab-${tab}`).click();
    await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
    expect(await cutIn(dialog), tab).toEqual([]);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  if (!(await page.getByTestId('perps-settings-key').isVisible())) await more.click();
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-shortcuts').click();
  const shortcuts = page.getByTestId('perps-shortcuts');
  for (const tab of ['general', 'trading', 'chart']) {
    await page.getByTestId(`perps-shortcuts-tab-${tab}`).click();
    expect(await cutIn(shortcuts), tab).toEqual([]);
    // Each shortcut's keys on its own row, beside its words.
    const rows = await shortcuts
      .locator('.lo-kb-row')
      .evaluateAll((all) =>
        all.map((row) => [row.querySelector('dt').getBoundingClientRect(), row.querySelector('dd').getBoundingClientRect()]),
      );
    for (const [words, keys] of rows) expect(keys.left, tab).toBeGreaterThanOrEqual(words.right - 0.5);
  }
  await page.keyboard.press('Escape');
  await expect(shortcuts).toHaveCount(0);
  if (!(await page.getByTestId('perps-panel-add').isVisible())) await more.click();
  await page.getByTestId('perps-panel-add').click();
  expect(await cutIn(page.getByTestId('perps-gallery'))).toEqual([]);
  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-layout-add').click();
  expect(await cutIn(page.getByTestId('perps-presets'))).toEqual([]);
  await page.getByTestId('perps-layout-add').click();
  if (!(await page.getByTestId('perps-alerts-bell').isVisible())) await more.click();
  await page.getByTestId('perps-alerts-bell').click();
  await page.getByTestId('perps-alerts-new').click();
  expect(await cutIn(page.getByTestId('perps-alert-dialog'))).toEqual([]);
});
