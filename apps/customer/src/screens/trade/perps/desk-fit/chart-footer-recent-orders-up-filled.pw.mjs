import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// At a 1440 window the chart shares its panel with the book and the recent orders take a quarter of the width: the chart
// footer's ranges, interval and Auto-scale lie whole inside the chart's own column, none cut or running into the book,
// and the recent orders' Market, Status, Side, Type, Amount and Filled headers and the Filled figures lie whole inside
// their panel with nothing scrolled.
test('desk at 1440x900: the chart footer and the recent orders up to Filled lie whole inside their panels', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  await expect(chart.locator('.chart-footer')).toBeVisible();
  const footer = await chart.evaluate((panel) => {
    const column = panel.querySelector('.pdc-main').getBoundingClientRect();
    const row = panel.querySelector('.chart-footer');
    const parts = [...row.children]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const box = el.getBoundingClientRect();
        return { text: el.textContent.trim(), left: box.left, right: box.right, cut: el.scrollWidth > el.clientWidth + 1 };
      });
    return { start: column.left, end: column.right, spill: row.scrollWidth - row.clientWidth, parts };
  });
  expect(footer.spill, JSON.stringify(footer)).toBeLessThanOrEqual(0);
  const autoscale = footer.parts.find((part) => part.text.includes('Auto-scale'));
  expect(autoscale, JSON.stringify(footer)).toBeTruthy();
  for (const part of footer.parts) {
    expect(part.cut, `${part.text} cut: ${JSON.stringify(footer)}`).toBe(false);
    expect(part.left, `${part.text}: ${JSON.stringify(footer)}`).toBeGreaterThanOrEqual(footer.start - 0.5);
    expect(part.right, `${part.text}: ${JSON.stringify(footer)}`).toBeLessThanOrEqual(footer.end + 0.5);
  }

  const orders = page.getByTestId('perps-recent-orders');
  await expect(orders.locator('tbody tr').first()).toBeVisible();
  const table = await orders.evaluate((panel) => {
    const region = panel.querySelector('.lt-table-scroll');
    const edge = region.getBoundingClientRect();
    const heads = [...region.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    const filled = heads.findIndex((text) => text.startsWith('Filled'));
    const ends = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return Math.max(cell.getBoundingClientRect().right, range.getBoundingClientRect().right);
    };
    return {
      scrolled: region.scrollLeft,
      end: edge.right,
      heads: [...region.querySelectorAll('thead th')].slice(0, filled + 1).map((th) => ({ text: th.textContent.trim(), end: ends(th) })),
      filled: [...region.querySelectorAll('tbody tr')].map((tr) => ends(tr.children[filled])),
    };
  });
  expect(table.scrolled).toBe(0);
  expect(table.heads.map((head) => head.text)).toEqual(['Market', 'Status', 'Side', 'Type', 'Amount', 'Filled']);
  for (const head of table.heads) expect(head.end, `${head.text}: ${JSON.stringify(table)}`).toBeLessThanOrEqual(table.end + 0.5);
  expect(table.filled.length).toBeGreaterThan(0);
  for (const end of table.filled) expect(end, `a Filled figure: ${JSON.stringify(table)}`).toBeLessThanOrEqual(table.end + 0.5);
});
