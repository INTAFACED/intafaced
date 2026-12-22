import { expect, test } from '@playwright/test';
import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const DRAWN = { headToEquity: 12, equityToToday: 29 };

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  // Catches: the account's figure drifting from its panel's head, or today's result from the figure, when a shared row height moves; types and lint measure nothing, and no other check reads these two gaps.
  test(`desk at ${width}x${height}: the account's equity sits under its panel's head, and today's result under it, as the approved compact account spaces them (#12921)`, async ({
    page,
  }) => {
    await openTradeDesk(page, width, height);
    const panel = page.locator('.pd-panel[data-type="account"]');
    await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');
    await expect(panel.getByTestId('perps-account-today')).toBeVisible();
    const m = await panel.evaluate((p) => {
      const at = (s) => p.querySelector(s).getBoundingClientRect();
      const equity = at('.ac-balance');
      return { headToEquity: equity.top - at('.pd-panel-head').bottom, equityToToday: at('.ac-row').top - equity.top };
    });
    for (const gap of ['headToEquity', 'equityToToday'])
      expect(Math.abs(m[gap] - DRAWN[gap]), `${gap}: ${JSON.stringify(m)}`).toBeLessThanOrEqual(1);
  });
}
