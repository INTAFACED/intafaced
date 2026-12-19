import { expect, test } from '@playwright/test';
import { openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  // Catches: the account's equity drawn over its title, or its day change pushed away from the figure it belongs to
  test(`desk at ${width}x${height}: the account's equity sits right under its title, and its change right under it`, async ({ page }) => {
    await openOwnDesk(page, width, height);
    const panel = page.locator('.pd-panel[data-type="account"]');
    await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');
    await expect(panel.locator('.account-change')).toBeVisible();
    const m = await panel.evaluate((p) => {
      const title = document.createRange();
      title.selectNodeContents(p.querySelector('.account-head h2').firstChild);
      const box = (s) => p.querySelector(s).getBoundingClientRect();
      return {
        titleToEquity: box('.account-balance').top - title.getBoundingClientRect().bottom,
        equityToChange: box('.account-change').top - box('.account-balance').bottom,
      };
    });
    for (const gap of [m.titleToEquity, m.equityToChange]) {
      expect(gap, JSON.stringify(m)).toBeGreaterThanOrEqual(-0.5);
      expect(gap, JSON.stringify(m)).toBeLessThanOrEqual(12);
    }
  });
}
