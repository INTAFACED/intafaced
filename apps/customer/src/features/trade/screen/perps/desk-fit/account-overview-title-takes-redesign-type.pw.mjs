import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the account tile's Overview is 13px medium, as every widget title, in the main text, as written`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const title = page.locator('.account-overview .overview-title').first();
    await expect.soft(title).toBeVisible();
    const drawn = await title.evaluate((el) => {
      const cs = getComputedStyle(el);
      const value = el.parentElement.querySelector('.overview-label');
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
    expect.soft(drawn).toEqual({
      words: 'Overview',
      transform: 'none',
      fontSize: 13,
      fontWeight: 540,
      spacing: 'normal',
      mainColour: true,
      startsWithRows: true,
    });
  });
