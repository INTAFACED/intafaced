import { routeDayTicker, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The chart's head is one slim row at 1440: the market, the last price and the change (with its "since") on
// the left, every toolbar key and the ⋮ menu on the same line at its end, none wrapped onto a second row.
test('desk at 1440x900: the chart head keeps the market, price, change and every toolbar key on one row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDayTicker(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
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
  // One line: every part's middle within a few pixels of the market's, and the head no taller than a slim row: the
  // redesign's panel head, 44 with its rule.
  for (const part of parts) expect(Math.abs(middle(part) - line), JSON.stringify(row)).toBeLessThanOrEqual(4);
  expect(row.head.bottom - row.head.top, JSON.stringify(row.head)).toBeLessThanOrEqual(44);
  // Nothing past the panel's end: the last key (the panel's menu) ends inside the head.
  expect(row.keys.at(-1).right).toBeLessThanOrEqual(row.head.right + 0.5);
  // The keys sit after the figures, at the row's end.
  expect(row.keys[0].left).toBeGreaterThanOrEqual(Math.max(...row.figures.map((f) => f.right)));
  // The candle's open, high, low and close are each shown whole in the order bar, no digit cut.
  const whole = await chart.locator('.ohlc').evaluate((bar) => {
    const b = bar.getBoundingClientRect();
    return [...bar.querySelectorAll('[data-testid="pc-ohlc"]')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right <= b.right + 0.5 && r.bottom <= b.bottom + 0.5;
    });
  });
  expect(whole).toEqual([true, true, true, true]);
});
