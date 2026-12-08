import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// A positions panel wide enough for the redesign's one line (issue 12900), Chart focus at 1710x985 and 1920x1080, draws
// each position on one line under one header line, and as the desk opens every figure and its header shows whole and
// uncovered with nothing scrolled, none on another. A narrower panel keeps the figures on one line, cuts its headings
// short and puts the keys under the figures (positions-narrow-panel-one-line-as-redesign).
for (const [width, height] of [
  [1710, 985],
  [1920, 1080],
])
  test(`desk at ${width}x${height}, Chart focus: each position is one line, every figure whole with nothing scrolled`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/futures');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'Chart focus', exact: true }).click();
    const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
    await expect(positions.locator('tbody tr')).toHaveCount(2);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/positions-${width}-chart-focus.png` });

    const seen = await positions.evaluate((list) => {
      const region = list.querySelector('.lt-table-scroll');
      const edge = region.getBoundingClientRect();
      const words = (cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const b = range.getBoundingClientRect();
        return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
      };
      // One line: the middles of every word drawn in the row (its close control's field aside) lie within half a line of
      // each other, and the row is no taller than the desk's row with its keys (2.75rem).
      const oneLine = (tr) => {
        const middles = [...tr.children]
          .filter((cell) => cell.dataset.cell !== 'actions')
          .flatMap((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.top + r.height / 2);
          });
        return Math.max(...middles) - Math.min(...middles) <= 8 && tr.getBoundingClientRect().height <= 2.75 * 16 + 0.5;
      };
      const heads = [...list.querySelectorAll('thead th')].filter((th) => th.textContent !== '');
      const cells = [...heads, ...list.querySelectorAll('tbody td:not([data-cell="actions"]):not([data-cell="keys"])')];
      const parts = cells.map((cell) => {
        const box = words(cell);
        const at = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        const inside = box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5;
        const row = cell.closest('tr').getAttribute('data-symbol') ?? 'header';
        return { name: `${row} ${cell.textContent}`, ...box, seen: inside && at !== null && cell.contains(at) };
      });
      return {
        scrolled: region.scrollLeft,
        overflow: region.scrollWidth - region.clientWidth,
        header: oneLine(list.querySelector('thead tr')),
        rows: [...list.querySelectorAll('tbody tr')].map(oneLine),
        hidden: parts.filter((one) => !one.seen).map((one) => one.name),
        overlaps: parts.flatMap((a, i) =>
          parts
            .slice(i + 1)
            .filter(
              (b) =>
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5,
            )
            .map((b) => `${a.name} on ${b.name}`),
        ),
      };
    });
    expect(seen).toEqual({ scrolled: 0, overflow: 0, header: true, rows: [true, true], hidden: [], overlaps: [] });
  });
