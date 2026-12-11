import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The Trade layout's narrow column shows every position's market, result and liquidation price, with their headers, and its
// keys (issue 12820): nothing scrolled sideways, no figure on another, and what is drawn at each figure's place is that
// figure. The redesign's S01 gives the positions half the column (issue 13830), so the first position is whole as the desk
// opens and each one after it is whole once the panel is scrolled down to it, never sideways. Each position keeps its other
// figures on the same line, reached sideways, as S01 and S21 draw them (issue 12921). A heading cut short with "…" counts
// as what it draws.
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

  const look = (symbol) =>
    positions.evaluate((list, symbol) => {
      const body = list.closest('.pd-panel-body');
      const row = symbol ? list.querySelector(`tbody tr[data-symbol="${symbol}"]`) : null;
      if (row) {
        const r = row.getBoundingClientRect();
        const e = body.getBoundingClientRect();
        if (r.bottom > e.bottom) body.scrollTop += r.bottom - e.bottom + 1;
      }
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
      const cells = [
        ...(row ? [] : heads),
        ...(row ? row : list).querySelectorAll(
          row ? 'td:not([data-cell="actions"])' : 'tbody tr:first-child td:not([data-cell="actions"])',
        ),
      ];
      // What shows with nothing scrolled: the market, the result, its percentage, the liquidation price and the keys.
      const first = ['unrealised', 'unrealised-pct', 'liquidation', 'keys'];
      const columnOf = (th) => [...th.parentElement.children].indexOf(th);
      const firstColumns = [
        0,
        ...[...list.querySelectorAll('tbody tr:first-child td')].flatMap((td, i) => (first.includes(td.dataset.cell) ? [i] : [])),
      ];
      const shown = (cell) =>
        cell.tagName === 'TH' ? firstColumns.includes(columnOf(cell)) : cell.matches(':first-child') || first.includes(cell.dataset.cell);
      const parts = cells.map((cell) => {
        const box = words(cell);
        const at = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        const inside =
          box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5 && box.top >= edge.top - 0.5 && box.bottom <= edge.bottom + 0.5;
        const row = cell.closest('tr').getAttribute('data-symbol') ?? 'header';
        return {
          name: `${row} ${cell.dataset.cell ?? ''} ${cell.textContent}`,
          ...box,
          row,
          keys: cell.dataset.cell === 'keys',
          middle: (box.top + box.bottom) / 2,
          first: shown(cell),
          seen: inside && at !== null && cell.contains(at),
        };
      });
      const firstLine = parts.filter((one) => one.first);
      return {
        scrolled: [body.scrollTop, region.scrollLeft],
        results: [...list.querySelectorAll('tbody [data-cell="unrealised"], tbody [data-cell="liquidation"]')].length,
        hidden: firstLine.filter((one) => !one.seen).map((one) => one.name),
        // Every other figure on the same line as its row's first one (a heading on the headings' line), past them.
        offLine: parts
          .filter((one) => !one.first && one.row && !one.keys)
          .filter((one) => Math.abs(one.middle - parts.find((f) => f.row === one.row).middle) > 8)
          .map((one) => one.name),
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
    }, symbol);
  // As the desk opens: nothing scrolled, the headers and the first position whole.
  expect(await look(null)).toEqual({ scrolled: [0, 0], results: 4, hidden: [], offLine: [], overlaps: [] });
  // Each position, the panel scrolled down to it: whole, and the table never scrolled sideways.
  for (const symbol of await positions.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')))) {
    const seen = await look(symbol);
    expect(seen.scrolled[1], symbol).toBe(0);
    expect({ hidden: seen.hidden, offLine: seen.offLine, overlaps: seen.overlaps }, symbol).toEqual({
      hidden: [],
      offLine: [],
      overlaps: [],
    });
  }
});
