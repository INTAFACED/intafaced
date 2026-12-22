import { test } from '@playwright/test';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
const phase = process.env.LOOK ?? 'before';

for (const [w, h] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  test(`look ${w}`, async ({ page }) => {
    await openDesk(page, w, h, () => publishLiveFigures(page));
    await page.waitForTimeout(1500);
    const shoot = async (name) => {
      await page.waitForTimeout(400);
      if (dir) await page.screenshot({ path: `${dir}/${phase}-${name}-${w}.png` });
    };
    await shoot('desk');
    await page.getByTestId('perps-watchlist-switch').first().click();
    await shoot('switch');
    await page.keyboard.press('Escape');
    await page.getByTestId('perps-watchlist-add').first().click();
    await shoot('search');
    await page.keyboard.type('bct');
    await shoot('search-bct');
    await page.keyboard.press('Escape');
  });
}
