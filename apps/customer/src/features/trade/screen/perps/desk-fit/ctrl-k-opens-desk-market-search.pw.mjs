import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The desk's main menu says "Search markets, Ctrl K" (intafaced issue 13365). On the desk, Ctrl or ⌘ with K puts focus in
// the desk's market search, ready to type, as / alone does; eth and Enter then open ETH-PERP on the desk.
for (const keys of ['Control+k', 'Meta+k']) {
  test(`desk at 1440x900: ${keys} opens the market search, and eth with Enter shows ETH-PERP`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/futures?symbol=BTC-PERP');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const field = page.getByTestId('perps-chart').locator('input.chart-symbol');
    await expect(field).toHaveValue('BTC-PERP');
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await expect(field).not.toBeFocused();
    await page.keyboard.press(keys);
    await expect(field).toBeFocused();
    await expect(page.getByTestId('perps-chart-search')).toBeVisible();
    await page.keyboard.type('eth');
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('ETH-PERP');
    await expect.poll(() => new URL(page.url()).searchParams.get('symbol')).toBe('ETH-PERP');
  });
}
