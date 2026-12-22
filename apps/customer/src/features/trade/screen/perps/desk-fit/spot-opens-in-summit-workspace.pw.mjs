import { expect, test } from '@playwright/test';
import {
  connectDeskWallet,
  openDesk,
  publishSpotMarkets,
  routeChartMarkets,
  routeDeskSettings,
  useDemoNode,
} from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const SYMBOL = 'PURR-USDC';
const VENUE = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id;
const panelOf = (page, type) => page.locator(`.sm-cell section.pd-panel[data-type="${type}"]`);
const summitTab = (page) => page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'Summit', exact: true });

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  test(`spot at ${width}x${height}: the spot address opens the Summit workspace with spot widgets, takes a second chart and keeps the spot ticket`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await openDesk(
      page,
      width,
      height,
      async () => {
        await routeChartMarkets(page);
        if (width >= 3000) await publishSpotMarkets(page);
      },
      `/trade/spot/${SYMBOL}`,
    );
    await expect(page).toHaveURL((url) => url.pathname === `/trade/spot/${SYMBOL}`);
    const room = page.locator(`.pd[data-screen="spot"][data-summit-surface] .pd-room.summit-room[data-desk="spot"]`);
    await expect(room).toHaveCount(1, { timeout: 60_000 });
    if (await page.getByRole('button', { name: 'Connect Demo Wallet' }).first().isVisible()) await connectDeskWallet(page);
    await expect(summitTab(page)).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('.sm-market').getByTestId('spot-strip-symbol')).toHaveText(SYMBOL);

    for (const type of ['chart', 'order-entry', 'depth', 'positions', 'account'])
      await expect(panelOf(page, type).first(), `${type} widget`).toBeVisible();
    if (width >= 1900) await expect(panelOf(page, 'tape').first(), 'trades widget').toBeVisible();
    for (const perpOnly of ['pnl', 'closed-trades', 'option-chain', 'option-payoff'])
      await expect(panelOf(page, perpOnly), `${perpOnly} is a perpetuals widget`).toHaveCount(0);
    await expect(page.locator('[data-testid="perps-chart-long"]').first()).toHaveText('Buy');

    const ticket = panelOf(page, 'order-entry');
    const buy = ticket.locator('form[data-testid="dk-form"][data-side="buy"]');
    await expect(buy).toBeVisible();
    const sell = ticket.locator('form[data-testid="dk-form"][data-side="sell"]');
    await expect(sell, 'one side of the ticket at a time').toBeHidden();
    await expect(buy.getByRole('textbox', { name: 'Amount', exact: true })).toBeVisible();
    await expect(buy.getByRole('button', { name: 'Buy PURR', exact: true })).toBeVisible();
    await expect(ticket.getByText(/leverage|liquidation/i)).toHaveCount(0);

    const place = buy.getByRole('button', { name: 'Buy PURR', exact: true });
    await expect(place, 'the key that places the order needs no scrolling').toBeInViewport({ ratio: 1 });
    await expect(panelOf(page, 'account').first().locator('[data-asset="USDC"] [data-cell="free"]')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.sm-market').getByText(/^Retail price improvement/), 'the strip cuts none of its notes').toBeInViewport({
      ratio: 1,
    });
    await expect(page.locator('.sm-market').getByTestId('dk-analytics-link')).toBeInViewport({ ratio: 1 });

    const blotter = panelOf(page, 'positions').first();
    await expect(blotter.getByRole('tab', { name: 'Open orders' })).toBeVisible();
    await expect(blotter.getByRole('tab', { name: 'Trade history' })).toBeVisible();

    if (width >= 3000) {
      await expect(page.locator('.sm-cell section.pd-panel[data-type="chart"]')).toHaveCount(7);
      const results = panelOf(page, 'scanner').getByRole('grid', { name: 'Screener results' });
      await expect(results).toHaveCount(2);
      await expect(results.first(), 'no gainer is made up where the venue gives no change').toContainText(
        'No market here has a known change',
      );
      await panelOf(page, 'scanner').first().getByRole('button', { name: 'Top volume', exact: true }).click();
      await expect(results.first(), 'prices at the step the venue takes').toContainText('4.5342');
      for (const table of await results.all()) await expect(table).not.toContainText(/\d\.\d{7,}/);
    }
    await panelOf(page, 'chart')
      .filter({ has: page.locator(`[data-market="${SYMBOL}"]`) })
      .first()
      .getByTestId('perps-chart-interval')
      .click();
    await page.getByTestId('perps-chart-interval-1h').click();
    await expect(page.getByTestId('pc-host').first()).toHaveAttribute('data-bars', /^[1-9]/);
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/after-spot-${width}.png` });

    const charts = await page.locator('.sm-cell section.pd-panel[data-type="chart"]').count();
    await page.getByTestId('perps-panel-add').click();
    const add = page.getByTestId('perps-gallery-chart');
    await expect(add).toBeEnabled();
    await add.click();
    await expect(page.locator('.sm-cell section.pd-panel[data-type="chart"]')).toHaveCount(charts + 1);
    await expect(page.getByTestId('perps-chart-below'), 'the candles have the whole chart until the DOM is opened').toHaveCount(0);
  });
}

test('spot at 1440x900: the DOM and its order keys open from the strip, and follow the market picked there', async ({ page }) => {
  test.setTimeout(180_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), `/trade/spot/${SYMBOL}`);
  const strip = page.getByTestId('venue-ticker');
  const keys = page.getByRole('group', { name: 'Trade from the chart' });
  const dom = page.getByRole('region', { name: 'Depth of market' });
  await expect(strip.getByTestId('spot-strip-symbol')).toHaveText(SYMBOL);
  await expect(keys).toHaveCount(0);
  await strip.getByRole('button', { name: 'Open DOM' }).click();
  await expect(dom).toHaveAttribute('data-symbol', SYMBOL);
  await expect(dom).toBeInViewport();
  await expect(keys.getByTestId('of-chart-buy')).toBeVisible();
  await expect(page.getByTestId('perps-chart-below'), 'one chart carries the DOM').toHaveCount(1);
  await dom.getByTestId('of-queue').scrollIntoViewIfNeeded();
  await expect(dom.getByRole('heading', { name: /^Depth of market for/ }), 'the ladder scrolls under its title').toBeInViewport({
    ratio: 1,
  });
  await expect(dom.getByRole('button', { name: 'Close DOM' }), 'and under the key that closes it').toBeInViewport({ ratio: 1 });
  await page.getByTestId('spot-strip-markets').click();
  await page.getByTestId('spot-strip-markets-BTC-USDC').click();
  await expect(page).toHaveURL((url) => url.pathname === '/trade/spot/BTC-USDC');
  await expect(strip.getByTestId('spot-strip-symbol')).toHaveText('BTC-USDC');
  await expect(dom).toHaveAttribute('data-symbol', 'BTC-USDC');
  await expect(strip.getByRole('button', { name: 'Close DOM' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.summit-room')).toHaveCount(1);
});

const myLayout = {
  id: 'my-spot-1',
  name: 'My spot',
  savedAt: new Date(DEMO_NOW - 86_400_000).toISOString(),
  desk: {
    v: 2,
    columns: 24,
    panels: [
      { id: 'chart', type: 'chart', settings: { interval: '1h' }, grid: { x: 0, y: 0, w: 17, h: 18 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 0, y: 18, w: 17, h: 6 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 17, y: 0, w: 7, h: 24 } },
    ],
    links: {
      members: { chart: 'green', positions: 'green', order: 'green' },
      groups: { green: { symbol: SYMBOL, venue: VENUE, kind: 'spot' } },
    },
  },
};

test('spot at 1440x900: a saved spot layout opens unchanged on the old address, and Summit is one choice away', async ({ page }) => {
  test.setTimeout(180_000);
  await openDesk(
    page,
    1440,
    900,
    async () => {
      await routeChartMarkets(page);
      await routeDeskSettings(page, 'trade.desk.layouts', {
        layouts: [],
        active: null,
        deleted: [],
        spot: { layouts: [myLayout], active: myLayout.id },
      });
    },
    `/trade/spot/${SYMBOL}`,
  );
  const tabs = page.getByRole('navigation', { name: 'Layouts' });
  await expect(tabs.getByRole('button', { name: 'My spot', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.pd-room[data-desk="spot"]')).toHaveCount(1);
  await expect(page.locator('.summit-room')).toHaveCount(0);
  await expect(page.locator('section.pd-panel[data-type="chart"]')).toHaveCount(1);
  await expect(page.locator('section.pd-panel[data-type="order-entry"] form[data-testid="dk-form"][data-side="buy"]')).toBeVisible();

  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-summit').click();
  await expect(summitTab(page)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.pd-room.summit-room[data-desk="spot"]')).toHaveCount(1);
  await expect(tabs.getByRole('button', { name: 'My spot', exact: true })).toBeVisible();
});
