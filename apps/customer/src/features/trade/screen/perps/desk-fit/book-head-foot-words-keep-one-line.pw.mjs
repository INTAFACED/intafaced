import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the chart book's position, P&L, read state and foot each keep one line, whole and inside it`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await expect(page.getByTestId('perps-depth').getByTestId('perps-book-row').first()).toBeVisible();
    const toggle = page.getByTestId('venue-book-tape-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('venue-book-tape')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const book = page.locator('.pdc-book:visible').first();
    await expect(book.getByTestId('perps-book-open-pnl')).toHaveText(/\d/);
    await expect(book.getByTestId('perps-book-as-of')).toHaveText(/^Every \d+ s$/);
    const seen = await book.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return ['perps-book-position', 'perps-book-open-pnl', 'perps-book-as-of', 'perps-book-said'].map((id) => {
        const part = el.querySelector(`[data-testid="${id}"]`);
        const range = document.createRange();
        range.selectNodeContents(part);
        const words = [...range.getClientRects()].filter((r) => r.width > 0);
        const end = part.closest('.dp-own, .dp-bar, .dp-foot').getBoundingClientRect();
        return {
          id,
          lines: new Set(words.map((r) => Math.round(r.top + r.height / 2))).size,
          inside: words.every((r) => r.left >= Math.max(box.left, end.left) - 0.5 && r.right <= Math.min(box.right, end.right) + 0.5),
          cut: part.scrollWidth > part.clientWidth + 1,
        };
      });
    });
    for (const one of seen) expect(one, JSON.stringify(seen)).toEqual({ id: one.id, lines: 1, inside: true, cut: false });
  });
