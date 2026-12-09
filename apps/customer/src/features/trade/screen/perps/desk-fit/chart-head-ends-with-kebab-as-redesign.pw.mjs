// The redesign's workspace picture (S01, issue 12921): the chart's head ends with a ⋮, as every other panel's head does
// (drawing, indicators, comparisons, then ⋮ at 1854 of 2528). The desk ended it with a gear. Now the chart's panel menu is
// drawn with the same ⋮ mark as Recent orders' head, in the grey of the chart's other keys, and it still opens the same
// menu (Go to date first). Checked on the Trade layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the chart's head ends with the panels' ⋮, as S01 draws it (#12921)`, async ({ page }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    await expect(chart.locator('.chart-tools')).toBeVisible();
    const orders = page.locator('section.pd-panel[data-type="orders"]').first();
    await expect(orders.locator(':scope > .pd-panel-head .chrome-actions > .chrome-btn:last-child svg')).toBeVisible();
    const panelMark = await orders
      .locator(':scope > .pd-panel-head .chrome-actions > .chrome-btn:last-child svg')
      .evaluate((svg) => svg.innerHTML);

    const drawn = await chart.locator('.chart-header').evaluate((h) => {
      const keys = [...h.querySelectorAll('.chart-tools button')].filter((b) => b.getClientRects().length > 0);
      const last = keys.at(-1);
      const first = keys[0];
      const l = last.getBoundingClientRect();
      const head = h.getBoundingClientRect();
      return {
        label: last.getAttribute('aria-label'),
        mark: last.querySelector('svg').innerHTML,
        grey: getComputedStyle(last).color === getComputedStyle(first).color,
        // Nothing the head draws sits after it.
        lastInHead: [...h.querySelectorAll('button')].every(
          (b) => b.getClientRects().length === 0 || b.getBoundingClientRect().right <= l.right + 0.5,
        ),
        inHead: l.top >= head.top && l.bottom <= head.bottom,
      };
    });
    expect(drawn).toEqual({ label: 'Panel menu', mark: panelMark, grey: true, lastInHead: true, inHead: true });

    // Pressed, it opens the chart's own menu, as the gear did.
    await chart.locator('.chart-tools').getByRole('button', { name: 'Panel menu' }).click();
    await expect(page.getByTestId('perps-chart-go-to-date')).toBeVisible();
    await expect(page.getByTestId('perps-chart-bar-replay')).toBeVisible();
    await page.keyboard.press('Escape');
  });
