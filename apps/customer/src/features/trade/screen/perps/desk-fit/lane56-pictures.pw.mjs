import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeDeskSettings, routeDayTicker, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeLiveVenue } from '../testing/live-venue.test-util.mjs';
import { openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { routeStopThatFires } from '../testing/stop-fires.test-util.mjs';
import { savedDeskOf } from '../testing/many-charts.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });
const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const shot = (page, name) => page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png`, animations: 'disabled' });
const MARKETS = /\/api\/v1\/venue\/markets(\?|$)/;
const refuse = (route) =>
  route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'TEST no answer' }) });

for (const [width, height] of [[1024, 900], [1280, 800], ...SIZES])
  test(`pictures at ${width}: live, the list unread, prices stopped`, async ({ page }) => {
    test.setTimeout(150_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeLiveVenue(page, { 'BTC-PERP': '59990', 'ETH-PERP': '3000' });
    });
    await expect(page.getByTestId('perps-strip-mark')).toBeVisible();
    await expect(page.getByTestId('perps-chart').first().locator('canvas').first()).toBeVisible();
    await shot(page, `live-${width}`);
    await page.route(MARKETS, refuse);
    await expect(page.getByTestId('venue-markets-unread')).toBeVisible({ timeout: 40_000 });
    await shot(page, `list-${width}`);
    await page.evaluate(() => window.__venue.fall());
    await expect(page.getByTestId('perps-strip-mark').locator('xpath=ancestor::section')).toContainText(/ at \d/, { timeout: 40_000 });
    await shot(page, `stopped-${width}`);
  });

for (const [width, height] of [[1280, 800], ...SIZES])
  test(`pictures at ${width}: the venue is silent`, async ({ page }) => {
    let silent = false;
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) =>
        silent && route.request().method() === 'GET'
          ? route.fulfill({
              status: 503,
              json: { code: 'ExchangeNotAvailable', message: 'TEST: the venue is not answering', intafacedCode: 'trade.venue.venue_down' },
            })
          : route.fallback(),
      );
    });
    await expect(page.getByTestId('perps-chart').first().locator('canvas').first()).toBeVisible();
    silent = true;
    await expect(page.getByTestId('venue-read-problem').first()).toBeVisible({ timeout: 30_000 });
    await page.clock.setFixedTime(new Date(DEMO_NOW + 120_000));
    await expect(page.getByTestId('venue-last-said').first()).toContainText('2 min');
    await shot(page, `silent-${width}`);
  });

const toast = (page) => page.locator('[data-slot="toast"]');
for (const [width, height] of SIZES)
  test(`pictures at ${width}: a stop fires, on the desk and beside a review`, async ({ page }) => {
    let fired = false;
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeStopThatFires(page, () => fired);
    });
    await expect(page.getByTestId('venue-positions').getByRole('row').nth(1)).toBeVisible();
    fired = true;
    await expect(toast(page).first()).toBeVisible({ timeout: 25_000 });
    await shot(page, `fired-${width}`);
  });

for (const [width, height] of SIZES)
  test(`pictures at ${width}: an order fills`, async ({ page }) => {
    test.setTimeout(120_000);
    const { venue, ticket, size, stop, review, confirm } = await openTradingDesk(page, width, height);
    await ticket.getByRole('button', { name: 'Market', exact: true }).click();
    await size.fill('0.01');
    await stop.fill('55000');
    await ticket.getByRole('button', { name: 'Review long' }).click();
    await expect(review).toBeVisible();
    await confirm.click();
    await signInWallet(page, venue, () => venue.orders.some((one) => one.trigger));
    await expect(review.getByTestId('venue-outcome').last()).toContainText('Filled on the venue');
    await shot(page, `filled-${width}`);
    await routeStopThatFires(page, () => true);
    await expect(toast(page).first()).toBeVisible({ timeout: 25_000 });
    await shot(page, `fired-review-${width}`);
  });

for (const [width, height] of SIZES)
  for (const count of [4, 9, 16])
    test(`pictures at ${width}: ${count} charts`, async ({ page }) => {
      await openDesk(page, width, height, async () => {
        await routeDeskSettings(page, 'trade.desk.layouts', savedDeskOf(count));
        await routeDayTicker(page);
      });
      await expect(page.getByTestId('venue-chart')).toHaveCount(count);
      await expect(page.getByTestId('perps-chart-last').last()).toHaveText(/\d/);
      await shot(page, `charts-${count}-${width}`);
    });

for (const [width, height] of SIZES)
  test(`pictures at ${width}: the desk opens while the venue is silent`, async ({ page }) => {
    await openDesk(page, width, height, () =>
      page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({
              status: 503,
              json: { code: 'ExchangeNotAvailable', message: 'TEST: the venue is not answering', intafacedCode: 'trade.venue.venue_down' },
            })
          : route.fallback(),
      ),
    );
    await expect(page.getByTestId('venue-read-problem').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, `cold-${width}`);
  });

for (const basis of ['mark', 'bid'])
  test(`pictures: a chart on the ${basis}`, async ({ page }) => {
    await openDesk(page, 1440, 900, () => publishLiveFigures(page));
    const chart = page.getByTestId('perps-chart').first();
    await expect(chart.locator('canvas').first()).toBeVisible();
    await chart.getByRole('button', { name: 'Panel menu' }).click();
    await page.getByTestId(`perps-chart-source-${basis}`).click();
    await shot(page, `basis-${basis}`);
  });
