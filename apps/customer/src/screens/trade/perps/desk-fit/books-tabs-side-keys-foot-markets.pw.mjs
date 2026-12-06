import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12827: parts of the desk that were cut or cramped at a 1440x900 computer.
test('desk at 1440x900: the book’s tabs, side keys and foot, and the markets’ figures, are whole', async ({ page }) => {
  await openDesk(page, 1440, 900);
  // At this width the book starts closed, so the chart fills its panel; its key opens it.
  await page.getByTestId('venue-book-tape-toggle').click();
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  await expect(column.getByTestId('perps-book-row').first()).toBeVisible();

  // Both tabs show whole above the book, and the foot's zoom keys inside the window.
  for (const name of ['Order book', 'Last trades']) {
    const tab = column.getByRole('tab', { name });
    const cut = await tab.evaluate((el) => el.parentElement.clientHeight < el.offsetHeight);
    expect(cut, `${name} is cut`).toBe(false);
  }
  await expect(column.getByTestId('perps-book-zoom-in')).toBeInViewport({ ratio: 1 });

  // Each side key has room on both sides of its word.
  for (const id of ['perps-book-long', 'perps-book-short']) {
    const room = await column.getByTestId(id).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return (el.getBoundingClientRect().width - range.getBoundingClientRect().width) / 2;
    });
    expect(room, id).toBeGreaterThanOrEqual(4);
  }

  // No figure in the markets list is cut by the panel's edge: each is whole inside it or wholly past it. A cell's words are
  // its text's boxes, not a heading's drag area, which fills the whole cell (issue 13829).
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
