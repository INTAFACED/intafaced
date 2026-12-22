import { expect, test } from '@playwright/test';
import { openDesk } from '../testing/desk-fit.test-util.mjs';
const dir = process.env.PERPS_FIT_SHOTS;
test('ink buy sheet', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill('purr');
  await expect(page.locator('.finder-dialog [data-market="PURR-USDC"]')).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.finder-buy').getByRole('dialog')).toBeVisible();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${dir}/ink-1440-buy-sheet.png` });
  await page.keyboard.type('25');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${dir}/ink-1440-buy-typed.png` });
});
test('ink solid', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await openDesk(page, 1440, 900);
  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill('eth');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${dir}/ink-1440-solid.png` });
});
test('ink red up', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await page.evaluate(() => { document.documentElement.dataset.upColor = 'red'; });
  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill('p');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${dir}/ink-1440-red-up.png` });
});
test('ink cannot load', async ({ page }) => {
  await page.route(/\/Finder-[^/]*\.js$/, (route) => route.abort());
  await openDesk(page, 1440, 900);
  await page.keyboard.press('Control+k');
  await expect(page.getByText('Search could not open')).toBeVisible();
  await page.screenshot({ path: `${dir}/ink-1440-cannot-load.png` });
});
