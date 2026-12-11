// The redesign's workspace picture (S01, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// a label or a time in a panel's head or foot is one line. In the chart's book column on the Trade layout, the head's
// "Account day P&L" left "P&L" alone on a second line, and the foot's "As of" time broke over two lines beside Flatten.
// Each now keeps one line, whole, and every head figure stays inside the column. Checked at 1710x985; at 1440x900 the
// Trade layout's chart panel is under the 760px from which its book stays open (issue 12877): no book column to check.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const lines = (el) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
  return tops.size;
};

for (const { width, height } of [{ width: 1710, height: 985 }])
  test(`desk at ${width}x${height}: the book's day P&L label and its as-of time each keep one line, whole`, async ({ page }) => {
    await openDesk(page, width, height);
    const book = page.locator('.pdc-book:not([data-only]):visible').first();
    const day = book.getByTestId('perps-book-day-pnl');
    await expect(day).toBeVisible();
    const asOf = book.getByTestId('perps-book-as-of');
    await expect(asOf).toHaveText(/^As of \S/);
    const seen = await book.evaluate((el, linesSrc) => {
      const count = new Function(`return (${linesSrc})`)();
      const label = el.querySelector('[data-testid="perps-book-day-pnl"]').previousElementSibling;
      const at = el.querySelector('[data-testid="perps-book-as-of"]');
      return {
        label: label.textContent,
        labelLines: count(label),
        labelCut: label.scrollWidth > label.clientWidth,
        figureInside: (() => {
          const box = el.getBoundingClientRect();
          return [...el.querySelectorAll('.pdc-pnl dt, .pdc-pnl dd')].every((cell) => {
            const r = cell.getBoundingClientRect();
            return r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && cell.scrollWidth <= cell.clientWidth;
          });
        })(),
        at: at.textContent,
        atLines: count(at),
        atCut: at.scrollWidth > at.clientWidth,
      };
    }, lines.toString());
    expect(seen.label, JSON.stringify(seen)).toBe('Account day P&L');
    expect(seen.labelLines, JSON.stringify(seen)).toBe(1);
    expect(seen.labelCut, JSON.stringify(seen)).toBe(false);
    expect(seen.figureInside, JSON.stringify(seen)).toBe(true);
    expect(seen.atLines, JSON.stringify(seen)).toBe(1);
    expect(seen.atCut, JSON.stringify(seen)).toBe(false);
  });
