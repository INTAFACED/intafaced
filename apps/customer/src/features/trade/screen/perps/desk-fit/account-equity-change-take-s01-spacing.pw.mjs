import { expect, test } from '@playwright/test';
import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const S01 = { titleToEquity: 28.5, equityToChange: 33.5 };

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the account's equity sits under its title, and its change under it, as S01 spaces them (#12921)`, async ({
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
    expect(m.titleToEquity, JSON.stringify(m)).toBeGreaterThanOrEqual(S01.titleToEquity - 1);
    expect(m.titleToEquity, JSON.stringify(m)).toBeLessThanOrEqual(S01.titleToEquity + 1);
    expect(m.equityToChange, JSON.stringify(m)).toBeGreaterThanOrEqual(S01.equityToChange - 1);
    expect(m.equityToChange, JSON.stringify(m)).toBeLessThanOrEqual(S01.equityToChange + 1);
  });
}
