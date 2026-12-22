import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const atTheEdges = (page) =>
  page.evaluate(() => {
    const cut = [];
    const left = [];
    for (const scroller of document.querySelectorAll(':is([data-type="positions"], [data-type="orders"]) .lt-table-scroll')) {
      const box = scroller.getBoundingClientRect();
      for (const cell of scroller.querySelectorAll(
        'tr > :is(th, td):not(:first-child, [colspan], [data-cell="keys"], [data-cell="actions"])',
      )) {
        const at = cell.getBoundingClientRect();
        const crosses = (at.right > box.right + 1 && at.left < box.right) || (at.left < box.left - 1 && at.right > box.left);
        if (!crosses || !cell.textContent.trim()) continue;
        (Number(getComputedStyle(cell).opacity) > 0.05 ? cut : left).push(cell.textContent.trim());
      }
    }
    return { cut, left: left.length };
  });

// Catches: a figure cut at a panel's edge, where "14,703.63" reads as the price 14,703; the cell holds the whole text, so only the drawn page tells.
for (const [width, height] of [
  [1440, 900],
  [1710, 985],
])
  test(`desk at ${width}x${height}: a column that doesn't fit its panel leaves whole, and scrolling brings it back`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const rows = page.locator('[data-type="positions"] tbody tr[data-row]');
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('[data-type="orders"] tbody tr').first()).toBeVisible();
    await expect.poll(async () => (await atTheEdges(page)).cut).toEqual([]);
    expect((await atTheEdges(page)).left, 'this desk has a column to leave out').toBeGreaterThan(0);

    const last = page.locator('[data-type="positions"] thead th').last();
    await page.locator('[data-type="positions"] .lt-table-scroll').evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
    await expect(last).toHaveCSS('opacity', '1');
    await expect.poll(async () => (await atTheEdges(page)).cut).toEqual([]);
  });
