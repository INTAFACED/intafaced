// The redesign's options picture (S02, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// in a wide room the order strip lies over the plot's top, and Auto-scale keeps that band free of candles. A resting
// order priced just above them (the demo world's sell 0.05 at 61,167.08) fell inside the band and ran through Long, Short
// and the candle readout. Now such a line is named by its tag under the band, never drawn through the strip.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: Options' chart names the sell priced into the strip's band under the strip`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const chart = page.locator('.pdc-main').first();
    const strip = chart.locator('.order-bar');
    await expect(strip).toBeVisible();
    const tag = chart.locator('[data-testid="chart-off-range-line"][data-price="61167.08"]');
    await expect(tag).toBeVisible();
    await expect(tag).toHaveAttribute('data-edge', 'above');
    await expect(tag).toContainText('61,167.08');
    const stripEnd = await strip.evaluate((el) => el.getBoundingClientRect().bottom);
    const tagTop = await tag.evaluate((el) => el.getBoundingClientRect().top);
    expect(tagTop).toBeGreaterThanOrEqual(stripEnd);
  });
