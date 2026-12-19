import { expect, test } from '@playwright/test';
import { deskRoles, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the option chain's price starts at the panel's inset and stands clear of the head's keys, with no divider of its own`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const roles = await deskRoles(page);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const views = page.locator('.pdo-views').first();
    await expect(views).toBeVisible();
    const drawn = await views.evaluate((el) => {
      const head = el.closest('.pd-panel-head');
      const end = (node) => node.getBoundingClientRect().right;
      const start = (node) => node.getBoundingClientRect().left;
      return {
        priceIn: start(el.querySelector('.chart-price')) - start(head.parentElement),
        keysAfterViews: start(head.querySelector(':scope > .pd-head-link')) - end(el),
        dividers: [...head.querySelectorAll('.head-sep')].length,
      };
    });
    expect(drawn.dividers, JSON.stringify(drawn)).toBe(0);
    expect(drawn.priceIn, JSON.stringify(drawn)).toBeCloseTo(roles.pad, 0);
    expect(drawn.keysAfterViews, JSON.stringify(drawn)).toBeGreaterThanOrEqual(0);
  });
