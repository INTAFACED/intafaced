import { connectDeskWallet, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 14563: on the spot desk the chart panel holds the chart, the ticket's strip and the book. Pressed toward the start
// (as J-cex-spot-03 #6 widens the order column to picture its table whole), the order column's border squeezed that panel
// to three grid columns, and the ticket's Buy limit sat on the Buy/Sell keys, the book's tabs on its best bid and ask,
// the chart's labels on each other. The border now stops where the chart panel keeps its least width.

/**
 * The words in `panel` (on its keys, tabs, rows and labels) drawn over one another: each pair of visible boxes (cut to what the boxes they sit in
 * show) that cross by more than 2px. The book's rows scroll under its own foot, so they are left out.
 */
const overDrawn = (panel) =>
  panel.evaluate((root) => {
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom];
      for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
        const style = getComputedStyle(box);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const c = box.getBoundingClientRect();
        [left, top, right, bottom] = [Math.max(left, c.left), Math.max(top, c.top), Math.min(right, c.right), Math.min(bottom, c.bottom)];
      }
      return right - left > 1 && bottom - top > 1 && getComputedStyle(el).visibility !== 'hidden' ? { left, top, right, bottom } : null;
    };
    const parts = [...root.querySelectorAll('*')]
      .filter((el) => !el.closest('[data-testid="venue-book-row"]'))
      .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
      .map((el) => ({ el, box: shown(el) }))
      .filter((part) => part.box);
    const crossed = [];
    for (let i = 0; i < parts.length; i += 1)
      for (let j = i + 1; j < parts.length; j += 1) {
        const [a, b] = [parts[i], parts[j]];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (across > 2 && down > 2) crossed.push(`${a.el.textContent.trim().slice(0, 24)} | ${b.el.textContent.trim().slice(0, 24)}`);
      }
    return crossed;
  });

for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
]) {
  test(`spot at ${width}x${height}: the order column widened as far as it goes leaves the chart, the ticket's strip and the book apart`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/spot/PURR-USDC');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const panel = page.getByTestId('perps-chart');
    await expect(panel.getByTestId('venue-book-tape')).toBeVisible();
    await expect(panel.getByTestId('of-chart-buy')).toBeVisible();
    expect(await overDrawn(panel), 'as the desk opens').toEqual([]);

    const border = page.getByRole('separator', { name: 'Resize the order column', exact: true });
    const opened = Number(await border.getAttribute('aria-valuenow'));
    await border.focus();
    for (let step = 0; step < 24; step += 1) await border.press('ArrowLeft');
    // The order column did widen, and stopped short of the chart's least three grid columns.
    await expect.poll(async () => Number(await border.getAttribute('aria-valuenow'))).toBeLessThan(opened);
    expect(Number(await border.getAttribute('aria-valuenow'))).toBeGreaterThan(Math.round(((6 + 3) / 24) * 100));
    await expect.poll(() => overDrawn(panel), { message: 'the order column widened as far as it goes' }).toEqual([]);
  });
}
