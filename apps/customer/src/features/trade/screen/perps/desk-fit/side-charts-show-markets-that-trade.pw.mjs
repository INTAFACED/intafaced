import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const NONE = Object.fromEntries(['last', 'high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((key) => [key, null]));
const tickers = (volumes) => ({
  venueId: 'test',
  asOf: new Date(DEMO_NOW).toISOString(),
  test: true,
  value: Object.fromEntries(
    Object.entries(volumes).map(([symbol, quoteVolume]) => [
      symbol,
      { ...NONE, symbol, quoteVolume, mark: '100', open: '87.5', change: '12.5', changePct: '0.1429' },
    ]),
  ),
});
const publishVolumes = async (page, volumes, waits = Promise.resolve()) => {
  await publishLiveFigures(page);
  await page.route(/\/api\/v1\/venue\/(trades|book|best-prices)\?/, (route) => {
    const url = new URL(route.request().url());
    if (!/^X[A-Z]+-PERP$/.test(url.searchParams.get('symbol') ?? '')) return route.fallback();
    url.searchParams.set('symbol', 'ETH-PERP');
    return route.fulfill({ json: demoAnswer(url.toString(), 'GET', null, { signedIn: true, now: DEMO_NOW }).json });
  });
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, async (route) => {
    await waits;
    await route.fulfill({ json: tickers(volumes) });
  });
};
const QUIET = { 'XSTK-PERP': '0', 'XLIQ-PERP': '0', 'XBIL-PERP': '0', 'XDEV-PERP': '0' };
const BUSY = {
  ...QUIET,
  'XSTD-PERP': '5.5',
  'XTGM-PERP': '1',
  'XFND-PERP': '70',
  'XRSK-PERP': '900',
  'BTC-PERP': '2845123456.7',
  'XCRS-PERP': '8000',
  'ETH-PERP': '912345678.9',
};
const BUSIEST_FIRST = ['ETH-PERP', 'XCRS-PERP', 'XRSK-PERP', 'XFND-PERP', 'XSTD-PERP', 'XTGM-PERP'];

const sideCharts = (page) => page.getByTestId('perps-frame').locator('[data-testid^="perps-chart-"][data-type="chart"]');
const expectDrawn = async (page, symbols) => {
  const charts = sideCharts(page);
  await expect(charts).toHaveCount(symbols.length, { timeout: 30_000 });
  for (const [at, symbol] of symbols.entries()) {
    await expect(charts.nth(at).locator('.pd-panel-search input')).toHaveValue(symbol);
    await expect(charts.nth(at).getByTestId('pc-host').locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByText(/^No chart from|^No trades in this period/)).toHaveCount(0);
};
const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS)
    await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/side-charts-${name}.png`, animations: 'disabled' });
};

for (const [width, height] of [
  [3440, 1440],
  [5120, 1440],
])
  // Catches: a side chart of a market nobody trades, one market drawn twice, or the venue's list order passing for its volume.
  test(`desk at ${width}x${height}: the side charts are the six busiest other markets, each once and each with a chart`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishVolumes(page, BUSY));
    await expectDrawn(page, BUSIEST_FIRST);
    await shot(page, `busiest-${width}`);
  });

// Catches: a first ultrawide desk that ignores the person's own list, or that moves its charts once a wallet connects; the plan's own test gets the list handed to it.
test('desk at 5120x1440: the person’s own markets stand first in the side charts, and connecting a wallet moves nothing', async ({
  page,
}) => {
  const symbols = ['XTGM-PERP', 'XSTK-PERP', 'XFND-PERP'];
  await openDesk(page, 5120, 1440, async () => {
    await publishVolumes(page, BUSY);
    await routeDeskSettings(page, 'trade.watchlists', [
      { id: 'mine', name: 'Mine', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }] },
    ]);
  });
  await expectDrawn(page, ['XTGM-PERP', 'XFND-PERP', 'ETH-PERP', 'XCRS-PERP', 'XRSK-PERP', 'XSTD-PERP']);
  await shot(page, 'own-list-first');
  const exposure = page.getByTestId('perps-frame').locator('.pd-panel').filter({ hasText: 'Exposure' }).first();
  await expect(exposure.locator('table')).toBeVisible();
  expect((await exposure.locator('table').boundingBox()).width, 'one market’s facts read as one group').toBeLessThanOrEqual(420);
});

// Catches: the same chart repeated to fill the side, or a hole in it, when only one or two other markets trade.
test('desk at 5120x1440: the fewer other markets trade, the larger their charts, and nothing is repeated or left empty', async ({
  page,
}) => {
  await openDesk(page, 5120, 1440, () => publishVolumes(page, { ...QUIET, 'BTC-PERP': '9', 'ETH-PERP': '7' }));
  await expectDrawn(page, ['ETH-PERP']);
  await shot(page, 'one-other');
  const chart = await sideCharts(page).first().boundingBox();
  const scanners = await page
    .getByTestId('perps-frame')
    .locator('[data-type="scanner"]')
    .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON()));
  expect(scanners).toHaveLength(2);
  expect(Math.abs(chart.x - scanners[0].x), 'starts under the first list').toBeLessThan(1);
  expect(Math.abs(chart.x + chart.width - scanners[1].right), 'ends under the second').toBeLessThan(1);
  const room = await page.getByTestId('perps-ticket').boundingBox();
  expect(Math.abs(chart.y + chart.height - room.y - room.height), 'reaches the foot of the desk').toBeLessThan(1);
});

// Catches: an empty side, or a chart of a market without trades, when the desk's own market is the only one that trades.
test('desk at 5120x1440: with no other market trading, the side is the desk’s own market day by day', async ({ page }) => {
  await openDesk(page, 5120, 1440, () => publishVolumes(page, { ...QUIET, 'BTC-PERP': '9', 'ETH-PERP': '0' }));
  await expectDrawn(page, ['BTC-PERP']);
  await expect(sideCharts(page).first().getByTestId('perps-chart-interval')).toContainText(/1d/i);
  await shot(page, 'own-market');
});

// Catches: a blank side, or six charts drawn and then swapped for others, while the venue's volumes are still being read.
test('desk at 5120x1440: until the volumes are known the side says it is loading, then draws the busiest once', async ({ page }) => {
  let release;
  const waits = new Promise((done) => (release = done));
  const asked = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/venue/candles') && url.searchParams.get('interval') === '1h') asked.push(url.searchParams.get('symbol'));
  });
  const opened = openDesk(page, 5120, 1440, () => publishVolumes(page, BUSY, waits));
  const coming = page.getByTestId('perps-frame').locator('.pd-panel[data-type="chart"][aria-busy="true"]');
  await expect(coming).toHaveCount(6);
  await expect(coming).toHaveText(Array.from({ length: 6 }, () => 'Loading…'));
  await expect(sideCharts(page)).toHaveCount(0);
  await shot(page, 'volumes-held');
  release();
  await opened;
  await expectDrawn(page, BUSIEST_FIRST);
  await expect(coming).toHaveCount(0);
  expect(
    asked.filter((symbol) => symbol in QUIET),
    'no market without trades was ever read for a side chart',
  ).toEqual([]);
});
