import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

for (const [width, height, folded] of [
  [1710, 985, ['Last', 'Margin', 'Leverage']],
  [1920, 1080, []],
])
  test(`desk at ${width}x${height}, Chart focus: each position's figures are one line, whole with nothing scrolled, and its keys take a second only where they must`, async ({
    page,
  }) => {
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
      const oneLine = (tr) => {
        const middles = [...tr.children]
          .filter((cell) => !['actions', 'keys'].includes(cell.dataset.cell))
          .flatMap((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.top + r.height / 2);
          });
        return Math.max(...middles) - Math.min(...middles) <= 8;
      };
      const drawn = (cell) => cell.textContent !== '' && cell.getClientRects().length > 0;
      const heads = [...list.querySelectorAll('thead th')].filter((th) => th.textContent !== '');
      const cells = [...heads, ...list.querySelectorAll('tbody td:not([data-cell="actions"]):not([data-cell="keys"])')].filter(drawn);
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
        tall: Math.max(...[...list.querySelectorAll('tbody tr')].map((tr) => Math.round(tr.getBoundingClientRect().height))),
        folded: heads.filter((th) => !drawn(th)).map((th) => th.textContent),
        opens: list.querySelectorAll('tbody [aria-expanded="false"]').length,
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
    const { tall, opens, ...rest } = seen;
    expect(rest).toEqual({ scrolled: 0, overflow: 0, header: true, rows: [true, true], folded, hidden: [], overlaps: [] });
    expect(tall).toBeLessThanOrEqual(folded.length > 0 ? 56 : 44);
    expect(opens).toBe(folded.length > 0 ? 2 : 0);
  });
