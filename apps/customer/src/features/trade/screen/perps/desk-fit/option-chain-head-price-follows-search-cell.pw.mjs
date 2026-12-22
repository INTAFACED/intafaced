import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the option chain names itself after its search cell and its price after its name, with no divider of its own`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const views = page.locator('.pdo-views').first();
    await expect(views).toBeVisible();
    const drawn = await views.evaluate((el) => {
      const head = el.closest('.pd-panel-head');
      const end = (node) => node.getBoundingClientRect().right;
      const start = (node) => node.getBoundingClientRect().left;
      const name = head.querySelector('[data-panel-title]');
      return {
        name: name.innerText.trim(),
        nameAfterSearch: start(name) - end(head.querySelector(':scope > .pd-head-search')),
        priceAfterName: start(el.querySelector('.chart-price')) - end(name),
        dividers: [...head.querySelectorAll('.head-sep')].length,
      };
    });
    expect(drawn.dividers, JSON.stringify(drawn)).toBe(0);
    expect(drawn.name, JSON.stringify(drawn)).toBe('BTC options');
    for (const gap of [drawn.nameAfterSearch, drawn.priceAfterName]) {
      expect(gap, JSON.stringify(drawn)).toBeGreaterThanOrEqual(0);
      expect(gap, JSON.stringify(drawn)).toBeLessThanOrEqual(12);
    }
  });
