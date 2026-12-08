import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// A position whose liquidation price sits far below the market leaves the chart's price scale on the candles:
// the scale takes in the entry, never the liquidation price, so the candles keep the height they have with Show open
// positions off. The demo world's BTC long is 10x cross, its liquidation about 8% below the candles. The scale is read
// where the chart's position overlay publishes it: the prices at the price pane's edges.
const number = (text) => Number(text.replace(/,/g, ''));

/** The prices at the price pane's top and bottom edges, as the position's own overlay reads them from the chart. */
async function readScale(page) {
  const overlay = page.getByTestId('exit-lines-overlay');
  const low = number(await overlay.getAttribute('data-price-bottom'));
  const high = number(await overlay.getAttribute('data-price-top'));
  return { low, high };
}

/** The scale once it has settled: the overlay reads the chart's scale once a second, so two reads past that agree. */
async function scaleOf(page) {
  let last = null;
  await expect
    .poll(
      async () => {
        const now = await readScale(page);
        const same = last !== null && now.low === last.low && now.high === last.high;
        last = now;
        return same;
      },
      { intervals: [1200] },
    )
    .toBe(true);
  return last;
}

test('desk at 1440x900: a far liquidation price stays out of the price scale, with the positions on or off (#13355)', async ({ page }) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page));
  const row = page.getByTestId('perps-blotter').getByTestId('venue-positions').locator('tbody tr[data-symbol="BTC-PERP"]');
  const liquidation = number(await row.locator('[data-cell="liquidation"]').innerText());
  const entry = number(await row.locator('[data-cell="entry"]').innerText());
  await expect(page.getByTestId('perps-chart').getByTestId('exit-line-entry')).toBeVisible();

  const shown = await scaleOf(page);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/liquidation-1440.png` });
  // The entry's label, low on the candles' scale, is set beside the chart's attribution logo, never over it.
  const logo = await page.getByTestId('perps-chart').locator('#tv-attr-logo').boundingBox();
  const label = await page.getByTestId('exit-line-entry').boundingBox();
  const apart =
    label.x >= logo.x + logo.width ||
    logo.x >= label.x + label.width ||
    label.y >= logo.y + logo.height ||
    logo.y >= label.y + label.height;
  expect(apart).toBe(true);
  // The entry is on the chart to read and drag; the liquidation price is below the scale's bottom.
  expect(shown.low).toBeLessThanOrEqual(entry);
  expect(shown.high).toBeGreaterThanOrEqual(entry);
  expect(shown.low).toBeGreaterThan(liquidation);

  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  await page.getByTestId('perps-settings-tab-chart-trading').click();
  await page.getByTestId('perps-settings-chart-openPositions').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-chart').getByTestId('exit-line-entry')).toHaveCount(0);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/liquidation-off-1440.png` });

  // Positions off: the candles' own scale, with nothing of the position in it. The demo world's entry sits inside the
  // candles' range, so the candles keep their height with the position on: the two scales span the same prices, give or
  // take a new bar.
  const bare = await scaleOf(page);
  expect(bare.low).toBeGreaterThan(liquidation);
  expect((bare.high - bare.low) / (shown.high - shown.low)).toBeGreaterThan(0.9);
});
