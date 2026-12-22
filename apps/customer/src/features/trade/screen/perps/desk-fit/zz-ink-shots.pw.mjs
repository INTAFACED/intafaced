import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
for (const [w, h] of [[1440, 900], [2560, 1440], [5120, 1440]]) {
  test(`ink ${w}`, async ({ page }) => {
    await openDesk(page, w, h);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Control+k');
    const input = page.locator('.finder-dialog input[name=global-search]');
    await expect(input).toBeFocused();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${dir}/ink-${w}-open.png` });
    await input.fill('eth');
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${dir}/ink-${w}-eth.png` });
    if (w === 1440) {
      await input.press('Alt+Enter'); await page.waitForTimeout(400);
      await page.screenshot({ path: `${dir}/ink-${w}-actions.png` });
      await page.keyboard.press('Escape');
      for (const [name, text] of [['close', 'close btc'], ['buy', 'buy eth 25'], ['none', 'zzqx']]) {
        await input.fill(text); await page.waitForTimeout(700);
        await page.screenshot({ path: `${dir}/ink-${w}-${name}.png` });
      }
    }
  });
}

test('ink buy and solid', async ({ page }) => {
  await page.emulateMedia({ reducedTransparency: 'reduce' }).catch(() => {});
  await openDesk(page, 1440, 900);
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  await input.fill('eth');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${dir}/ink-1440-solid.png` });
});
