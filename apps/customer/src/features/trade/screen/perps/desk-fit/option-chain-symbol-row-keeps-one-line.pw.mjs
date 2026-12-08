// The redesign's options picture (S02, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// every chain row is one line. A contract with no strike yet is named by its symbol, and the demo world's
// TEST-BTC-NOTERMS-C wrapped onto two lines in its 6.4rem strike column, the one row of the chain that did. It now keeps one
// line, ending in "…" when the column is too narrow, with its whole name in the cell's text and its title.
// Checked on the Options layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: a chain row named by its symbol keeps one line, as the strike rows do`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const row = page.locator('.pdo .chain-row[data-symbol="TEST-BTC-NOTERMS-C"]').first();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeVisible();
    const drawn = await row.evaluate((el) => {
      const cell = el.querySelector('.chain-strike');
      const lineHeight = parseFloat(getComputedStyle(cell).lineHeight);
      const struck = el.parentElement.querySelector('.chain-row:not([data-symbol="TEST-BTC-NOTERMS-C"])');
      return {
        text: cell.textContent,
        title: cell.getAttribute('title'),
        lines: Math.round(cell.getBoundingClientRect().height / lineHeight),
        cut: cell.scrollWidth > cell.clientWidth,
        ellipsis: getComputedStyle(cell).textOverflow,
        rowHeight: el.getBoundingClientRect().height,
        struckRowHeight: struck.getBoundingClientRect().height,
      };
    });
    expect(drawn.lines, JSON.stringify(drawn)).toBe(1);
    expect(drawn.rowHeight, JSON.stringify(drawn)).toBe(drawn.struckRowHeight);
    expect(drawn.text, JSON.stringify(drawn)).toBe('TEST-BTC-NOTERMS-C');
    expect(drawn.title, JSON.stringify(drawn)).toBe('TEST-BTC-NOTERMS-C');
    if (drawn.cut) expect(drawn.ellipsis, JSON.stringify(drawn)).toBe('ellipsis');
  });
