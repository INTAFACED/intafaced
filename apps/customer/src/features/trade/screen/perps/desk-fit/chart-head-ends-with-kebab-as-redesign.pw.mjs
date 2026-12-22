import { expect, test } from '@playwright/test';
import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the chart's head ends with the panels' ⋮, as S01 draws it (#12921)`, async ({ page }) => {
    await openTradeDesk(page, width, height);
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
        lastInHead: [...h.querySelectorAll('button')].every(
          (b) => b.getClientRects().length === 0 || b.getBoundingClientRect().right <= l.right + 0.5,
        ),
        inHead: l.top >= head.top && l.bottom <= head.bottom,
      };
    });
    expect(drawn).toEqual({ label: 'Panel menu', mark: panelMark, grey: true, lastInHead: true, inHead: true });

    await chart.locator('.chart-tools').getByRole('button', { name: 'Panel menu' }).click();
    await expect(page.getByTestId('perps-chart-go-to-date')).toBeVisible();
    await expect(page.getByTestId('perps-chart-bar-replay')).toBeVisible();
    await page.keyboard.press('Escape');
  });
