import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The Trade layout's narrow column shows every position's figures, its result and liquidation price included, with their
// headers, as the desk opens: nothing scrolled, no figure on another, and what is drawn at each figure's place is that
// figure (issue 12820). A heading cut short with "…" (issue 12921) counts as what it draws.
test('desk at 1440x900: each position shows its unrealised result and liquidation price with nothing scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  await expect(positions.locator('tbody tr')).toHaveCount(2);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/positions-1440.png` });

  const seen = await positions.evaluate((list) => {
    const body = list.closest('.pd-panel-body');
    const region = list.querySelector('.lt-table-scroll');
    const edge = body.getBoundingClientRect();
    // A cell's words as drawn: a heading cut short with "…" draws only inside its button.
    const words = (cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const b = range.getBoundingClientRect();
      const clip = cell.querySelector('.lt-sort')?.getBoundingClientRect() ?? b;
      return { left: Math.max(b.left, clip.left), right: Math.min(b.right, clip.right), top: b.top, bottom: b.bottom };
    };
    const heads = [...list.querySelectorAll('thead th')].filter((th) => th.getClientRects().length > 0 && th.textContent.trim());
    const cells = [...heads, ...list.querySelectorAll('tbody td:not([data-cell="actions"])')];
    const parts = cells.map((cell) => {
      const box = words(cell);
      const at = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
      const inside =
        box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5 && box.top >= edge.top - 0.5 && box.bottom <= edge.bottom + 0.5;
      const row = cell.closest('tr').getAttribute('data-symbol') ?? 'header';
      return { name: `${row} ${cell.dataset.cell ?? ''} ${cell.textContent}`, ...box, seen: inside && at !== null && cell.contains(at) };
    });
    return {
      scrolled: [body.scrollTop, region.scrollLeft],
      results: [...list.querySelectorAll('tbody [data-cell="unrealised"], tbody [data-cell="liquidation"]')].length,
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
  expect(seen).toEqual({ scrolled: [0, 0], results: 4, hidden: [], overlaps: [] });
});
