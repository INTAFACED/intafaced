import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the option chain's price follows its search cell as the chart's does, with no divider of its own`, async ({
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
      const chart = document.querySelector('[data-testid=perps-chart] .pd-panel-head');
      return {
        chainPriceAfterSearch: start(el.querySelector('.chart-price')) - end(head.querySelector(':scope > .pd-head-search')),
        chartPriceAfterSearch: start(chart.querySelector('.chart-price')) - end(chart.querySelector(':scope > .pd-head-search')),
        dividers: [...head.querySelectorAll('.head-sep')].length,
      };
    });
    expect(drawn.dividers, JSON.stringify(drawn)).toBe(0);
    expect(drawn.chainPriceAfterSearch, JSON.stringify(drawn)).toBeGreaterThanOrEqual(7.5);
    expect(drawn.chainPriceAfterSearch, JSON.stringify(drawn)).toBeLessThanOrEqual(8.5);
    expect(Math.abs(drawn.chainPriceAfterSearch - drawn.chartPriceAfterSearch), JSON.stringify(drawn)).toBeLessThanOrEqual(0.5);
  });
