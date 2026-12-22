import { expect, test } from '@playwright/test';
import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const OBSIDIAN = { titleToEquity: 25, equityToChange: 24 };

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  // Catches: the account's figure drifting from its title, or its change from the figure, when a shared row height moves; types and lint measure nothing, and no other check reads these two gaps.
  test(`desk at ${width}x${height}: the account's equity sits under its title, and its change under it, as the approved Obsidian panel spaces them (#12921)`, async ({
    page,
  }) => {
    await openTradeDesk(page, width, height);
    const panel = page.locator('.pd-panel[data-type="account"]');
    await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');
    await expect(panel.locator('.account-change')).toBeVisible();
    const m = await panel.evaluate((p) => {
      const title = document.createRange();
      title.selectNodeContents(p.querySelector('.account-head h2').firstChild);
      const top = (s) => p.querySelector(s).getBoundingClientRect().top;
      const at = title.getBoundingClientRect().top;
      return { titleToEquity: top('.account-balance') - at, equityToChange: top('.account-change') - top('.account-balance') };
    });
    expect(m.titleToEquity, JSON.stringify(m)).toBeGreaterThanOrEqual(OBSIDIAN.titleToEquity - 1);
    expect(m.titleToEquity, JSON.stringify(m)).toBeLessThanOrEqual(OBSIDIAN.titleToEquity + 1);
    expect(m.equityToChange, JSON.stringify(m)).toBeGreaterThanOrEqual(OBSIDIAN.equityToChange - 1);
    expect(m.equityToChange, JSON.stringify(m)).toBeLessThanOrEqual(OBSIDIAN.equityToChange + 1);
  });
}
