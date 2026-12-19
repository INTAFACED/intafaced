import { expect, test } from '@playwright/test';
import { deskRoles, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  // Catches: the account's Overview title in another size than the desk's labels, shouted in capitals or off its rows
  test(`desk at ${width}x${height}: the account's Overview title is a label in the main text, as written, level with its rows`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const title = page.locator('.account-overview .overview-title').first();
    await expect(title).toBeVisible();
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
    const roles = await deskRoles(page);
    expect(drawn).toEqual({
      words: 'Overview',
      transform: 'none',
      fontSize: Number.parseFloat(roles.label),
      fontWeight: Number(roles.strong),
      spacing: 'normal',
      mainColour: true,
      startsWithRows: true,
    });
  });
