// Issue 12921 (finding 3 of the picture review on 62bb771): in the redesign's workspace picture (S01, and S21 the same) the
// account's equity sits straight under its title, the letters' tops 25.5 apart, and the change line 36.5 under the equity.
// Ours put the 8 of space above the equity, so the equity stood 34.5 under the title and the change 27 under it.
// Measured here on the boxes the words sit in: the title's own words, then the equity's and the change's 24px lines. Their
// tops stand 3 under the letters' tops at 21px and 7 under them at 13px (measured on our desk at 2x), so S01 gives 28.5
// from the title's words to the equity's line, and 33.5 from the equity's line to the change's.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const S01 = { titleToEquity: 28.5, equityToChange: 33.5 };

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the account's equity sits under its title, and its change under it, as S01 spaces them (#12921)`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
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
