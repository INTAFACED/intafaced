// The redesign's options picture (S02, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// the account tile's foot names its overview "Overview" as written, 13px bold in the main text colour, where the desk had
// small spaced capitals in the muted grey ("OVERVIEW"). Checked on the Options layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the account tile's Overview is 13px bold in the main text, as written`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const title = page.locator('.account-overview .overview-title').first();
    await expect(title).toBeVisible();
    const drawn = await title.evaluate((el) => {
      const cs = getComputedStyle(el);
      const value = el.parentElement.querySelector('.overview-label');
      // The main text colour, as the account's value draws it.
      const main = getComputedStyle(document.querySelector('.account-balance')).color;
      return {
        words: el.innerText,
        transform: cs.textTransform,
        fontSize: parseFloat(cs.fontSize),
        fontWeight: Number(cs.fontWeight),
        spacing: cs.letterSpacing,
        mainColour: cs.color === main,
        startsWithRows: value ? Math.abs(el.getBoundingClientRect().left - value.getBoundingClientRect().left) <= 0.5 : true,
      };
    });
    expect(drawn).toEqual({
      words: 'Overview',
      transform: 'none',
      fontSize: 13,
      fontWeight: 700,
      spacing: 'normal',
      mainColour: true,
      startsWithRows: true,
    });
  });
