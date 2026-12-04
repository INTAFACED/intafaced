import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The Trade layout's narrow column draws each position on one line under one header line (the redesign, issue 12900,
// which replaced issue 12820's two lines): as the desk opens nothing is scrolled, and every figure, its header with it,
// shows whole and uncovered once the table is scrolled sideways to it, never under the Close key held at the row's end.
test('desk at 1440x900: each position is one line, and every figure shows once scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  await expect(positions.locator('tbody tr')).toHaveCount(2);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/positions-1440.png` });

  const lines = await positions.evaluate((list) => {
    const body = list.closest('.pd-panel-body');
    const region = list.querySelector('.lt-table-scroll');
    // One line: the middles of every word drawn in the row lie within half a line of each other, and the row is no
    // taller than the desk's row with its keys (2.75rem).
    const oneLine = (tr) => {
      const middles = [...tr.children].flatMap((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.top + r.height / 2);
      });
      return Math.max(...middles) - Math.min(...middles) <= 8 && tr.getBoundingClientRect().height <= 2.75 * 16 + 0.5;
    };
    return {
      scrolled: [body.scrollTop, region.scrollLeft],
      header: oneLine(list.querySelector('thead tr')),
      rows: [...list.querySelectorAll('tbody tr')].map(oneLine),
    };
  });
  expect(lines).toEqual({ scrolled: [0, 0], header: true, rows: [true, true] });

  // As the desk opens, the first figures (market, side and quantity) and their headers are whole and uncovered, and the
  // held close cell draws a ruled edge, so a figure scrolling under it is never read as a whole one.
  const opening = await positions.evaluate((list) => {
    const region = list.querySelector('.lt-table-scroll').getBoundingClientRect();
    const held = list.querySelector('tbody tr td:last-child');
    const seen = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const b = range.getBoundingClientRect();
      const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
      return b.left >= region.left - 0.5 && b.right <= held.getBoundingClientRect().left + 0.5 && at !== null && cell.contains(at);
    };
    const firsts = [...list.querySelectorAll('tr')].flatMap((tr) => [...tr.children].slice(0, 3));
    return {
      hidden: firsts.filter((cell) => !seen(cell)).map((cell) => cell.textContent),
      edge: parseFloat(getComputedStyle(held).borderInlineStartWidth) >= 1,
    };
  });
  expect(opening).toEqual({ hidden: [], edge: true });

  const figures = positions.locator('thead th:not(:empty), tbody td:not([data-cell="actions"]):not([data-cell="keys"])');
  const hidden = [];
  for (let i = 0; i < (await figures.count()); i++) {
    const cell = figures.nth(i);
    await cell.scrollIntoViewIfNeeded();
    const seen = await cell.evaluate((el) => {
      const edge = el.closest('.lt-table-scroll').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      const b = range.getBoundingClientRect();
      const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
      const inside = b.left >= edge.left - 0.5 && b.right <= edge.right + 0.5;
      return {
        name: `${el.closest('tr').getAttribute('data-symbol') ?? 'header'} ${el.textContent}`,
        ok: inside && at !== null && el.contains(at),
      };
    });
    if (!seen.ok) hidden.push(seen.name);
  }
  expect(hidden).toEqual([]);
});
