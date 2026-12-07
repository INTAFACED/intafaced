// The redesign's options picture (S02, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// the option chain's head reads "AAOI | $40.86 ▲ … Chain": the underlying's price starts 9.5 after the search cell's
// divider, as the chart head's price starts 10 after its own. The desk's chain head drew a second divider of its own there,
// with 16 + 14 + 10 + 10 + 8 around it, so the price stood 59 after the search cell, an empty cell before it.
// Checked on the Options layout at 1710x985 and 1440x900.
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
        // Every 1px rule in the head between its search cell and the Chain tab.
        dividers: [...head.querySelectorAll('.head-sep')].length,
      };
    });
    expect(drawn.dividers, JSON.stringify(drawn)).toBe(0);
    expect(drawn.chainPriceAfterSearch, JSON.stringify(drawn)).toBeGreaterThanOrEqual(9);
    expect(drawn.chainPriceAfterSearch, JSON.stringify(drawn)).toBeLessThanOrEqual(10.5);
    expect(Math.abs(drawn.chainPriceAfterSearch - drawn.chartPriceAfterSearch), JSON.stringify(drawn)).toBeLessThanOrEqual(0.5);
  });
