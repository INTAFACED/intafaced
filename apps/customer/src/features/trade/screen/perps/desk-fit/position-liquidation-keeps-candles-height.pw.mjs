import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const number = (text) => Number(text.replace(/,/g, ''));

async function readScale(page) {
  const overlay = page.getByTestId('exit-lines-overlay');
  const low = number(await overlay.getAttribute('data-price-bottom'));
  const high = number(await overlay.getAttribute('data-price-top'));
  return { low, high };
}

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
  const liquidation = number((await row.locator('[data-cell="liquidation"]').innerText()).trim().split(/\s/)[0]);
  const entry = number(await row.locator('[data-cell="entry"]').innerText());
  await expect(page.getByTestId('perps-chart').getByTestId('exit-line-entry')).toBeVisible();

  const shown = await scaleOf(page);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/liquidation-1440.png` });
  const logo = await page.getByTestId('perps-chart').locator('#tv-attr-logo').boundingBox();
  const label = await page.getByTestId('exit-line-entry').boundingBox();
  const apart =
    label.x >= logo.x + logo.width ||
    logo.x >= label.x + label.width ||
    label.y >= logo.y + logo.height ||
    logo.y >= label.y + label.height;
  expect(apart).toBe(true);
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

  const bare = await scaleOf(page);
  expect(bare.low).toBeGreaterThan(liquidation);
  expect((bare.high - bare.low) / (shown.high - shown.low)).toBeGreaterThan(0.9);
});
