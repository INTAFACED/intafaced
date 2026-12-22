import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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
      const words = (cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const b = range.getBoundingClientRect();
        const clip = cell.querySelector('.lt-sort')?.getBoundingClientRect() ?? b;
        return { left: Math.max(b.left, clip.left), right: Math.min(b.right, clip.right), top: b.top, bottom: b.bottom };
      };
      const heads = [...list.querySelectorAll('thead th')].filter((th) => th.getClientRects().length > 0 && th.textContent.trim());
      const drawn = (cell) => cell.getClientRects().length > 0;
      const figures = [
        ...(row ? row : list).querySelectorAll(
          row ? 'td:not([data-cell="actions"])' : 'tbody tr:first-child td:not([data-cell="actions"])',
        ),
      ];
      const cells = [...(row ? [] : heads), ...figures.filter(drawn)];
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
        elsewhere: figures.filter((cell) => !drawn(cell) && cell.dataset.cell !== 'more').map((cell) => cell.dataset.cell),
        results: [...list.querySelectorAll('tbody [data-cell="unrealised"], tbody [data-cell="liquidation"]')].length,
        hidden: firstLine.filter((one) => !one.seen).map((one) => one.name),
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
  const ELSEWHERE = ['last', 'margin', 'leverage'];
  expect(await look(null)).toEqual({ scrolled: [0, 0], elsewhere: ELSEWHERE, results: 4, hidden: [], offLine: [], overlaps: [] });
  for (const symbol of await positions.locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')))) {
    const seen = await look(symbol);
    expect(seen.scrolled[1], symbol).toBe(0);
    expect({ hidden: seen.hidden, offLine: seen.offLine, overlaps: seen.overlaps, elsewhere: seen.elsewhere }, symbol).toEqual({
      hidden: [],
      offLine: [],
      overlaps: [],
      elsewhere: ELSEWHERE,
    });
  }
  const btc = positions.locator('tbody tr[data-symbol="BTC-PERP"]');
  await expect(btc.locator('.pd-row-margin')).toHaveText(/^Margin 1,440\.95\s*10× Cross$/);
  await btc.getByRole('button', { name: 'All figures and actions for BTC-PERP' }).click();
  await expect(btc.locator('[data-more="last"]')).toContainText('58,847');
});
