import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
for (const [name, w, h, path] of [['home', 1440, 900, '/home'], ['phone-home', 390, 844, '/home'], ['phone-desk', 390, 844, '/trade/futures?symbol=BTC-PERP']]) {
  test(`ink ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' } });
    await page.goto(path);
    await page.waitForFunction((l) => !document.querySelector(l), LOADING, { timeout: 15_000 }).catch(() => {}); await page.waitForTimeout(2000);
    await page.screenshot({ path: `${dir}/other-${name}-before.png` });
    await page.keyboard.press('Control+k');
    const input = page.locator('input[name=global-search]');
    if (name !== 'phone-desk') await expect(input).toBeFocused();
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${dir}/other-${name}-open.png` });
    await page.keyboard.type('eth');
    if (name !== 'phone-desk') await expect(input).toHaveValue('eth');
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${dir}/other-${name}-eth.png` });
  });
}
