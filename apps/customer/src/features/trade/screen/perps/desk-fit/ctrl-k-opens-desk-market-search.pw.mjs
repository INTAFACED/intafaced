import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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
    const search = page.locator('.finder-dialog input[name="global-search"]');
    await expect(search).toBeFocused();
    await expect(page.getByTestId('perps-chart-search')).toBeHidden();
    await search.fill('eth');
    await expect(page.locator('.finder-dialog [role="option"][aria-selected="true"]')).toHaveAttribute('data-market', 'ETH-PERP');
    await search.press('Enter');
    await expect(search).toHaveCount(0);
    await expect(field).toHaveValue('ETH-PERP');
    await expect.poll(() => new URL(page.url()).searchParams.get('symbol')).toBe('ETH-PERP');
    await page.keyboard.press('/');
    await expect(field).toBeFocused();
    await expect(page.getByTestId('perps-chart-search')).toBeVisible();
    await page.keyboard.type('btc');
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('BTC-PERP');
    await expect.poll(() => new URL(page.url()).searchParams.get('symbol')).toBe('BTC-PERP');
  });
}
