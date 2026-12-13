import { routeDayTicker, node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: the chart head keeps the market, price, change and every toolbar key on one row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDayTicker(page);
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('perps-chart-last')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-change')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-change')).toContainText('24h');
  const row = await chart.evaluate((panel) => {
    const head = panel.querySelector('.pd-panel-head');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const keys = [...head.querySelectorAll('.chart-tools > button')];
    return {
      head: box(head),
      search: box(head.querySelector('.pd-panel-search')),
      figures: [...head.querySelectorAll('.chart-price, .chart-change')].map(box),
      keys: keys.map(box),
    };
  });
  const middle = (b) => (b.top + b.bottom) / 2;
  const line = middle(row.search);
  const parts = [...row.figures, ...row.keys];
  for (const part of parts) expect(Math.abs(middle(part) - line), JSON.stringify(row)).toBeLessThanOrEqual(4);
  expect(row.head.bottom - row.head.top, JSON.stringify(row.head)).toBeLessThanOrEqual(44);
  expect(row.keys.at(-1).right).toBeLessThanOrEqual(row.head.right + 0.5);
  expect(row.keys[0].left).toBeGreaterThanOrEqual(Math.max(...row.figures.map((f) => f.right)));
  const whole = await chart.locator('.ohlc').evaluate((bar) => {
    const b = bar.getBoundingClientRect();
    return [...bar.querySelectorAll('[data-testid="pc-ohlc"]')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right <= b.right + 0.5 && r.bottom <= b.bottom + 0.5;
    });
  });
  expect(whole).toEqual([true, true, true, true]);
});
