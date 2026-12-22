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
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/options-orders-${width}.png` });
    const tag = chart.locator('[data-testid="chart-tag"]:visible[aria-label*="61,167.08"]');
    await expect(tag).toBeVisible();
    await expect(tag).toHaveAttribute('data-at', /^(above|more)$/);
    await expect(tag).toContainText(/↑ (Sell .*61,167\.08|\d+ more)/);
    const stripEnd = await strip.evaluate((el) => el.getBoundingClientRect().bottom);
    const tagTop = await tag.evaluate((el) => el.getBoundingClientRect().top);
    expect(tagTop).toBeGreaterThanOrEqual(stripEnd);
  });
