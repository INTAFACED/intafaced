import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900: the book’s tabs, side keys and foot, and the markets’ figures, are whole', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();

  for (const name of ['Order book', 'Last trades']) {
    const tab = column.getByRole('tab', { name });
    const cut = await tab.evaluate((el) => el.parentElement.clientHeight < el.offsetHeight);
    expect(cut, `${name} is cut`).toBe(false);
  }
  await expect(column.getByTestId('perps-book-said')).toBeInViewport({ ratio: 1 });
  await expect(column.getByTestId('perps-book-long-limit')).toBeInViewport({ ratio: 1 });

  for (const id of ['perps-book-long', 'perps-book-short', 'perps-book-flatten']) {
    const room = await column.getByTestId(id).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return (el.getBoundingClientRect().width - range.getBoundingClientRect().width) / 2;
    });
    expect(room, id).toBeGreaterThanOrEqual(4);
  }

  const cut = await page.getByTestId('venue-contract-list').evaluate((list) => {
    const edge = list.getBoundingClientRect().right;
    return [...list.querySelectorAll('th, tbody td')]
      .map((cell) => {
        const boxes = [];
        const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(t);
          boxes.push(...[...range.getClientRects()].filter((r) => r.width > 0));
        }
        const left = Math.min(...boxes.map((r) => r.left));
        const right = Math.max(...boxes.map((r) => r.right));
        return { text: cell.textContent.trim(), left, right };
      })
      .filter(({ text, left, right }) => text && left < edge - 0.5 && right > edge + 0.5);
  });
  expect(cut).toEqual([]);
});
