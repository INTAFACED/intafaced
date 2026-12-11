import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// A Positions panel narrower than a position's one line keeps the redesign's one header line and each position's figures
// on one line, as S02 and S21 draw them (issue 12921): each heading on one line, one cut short ending in "…" with its whole
// name kept, and each heading over its own figures. Before, the headings wrapped onto as many as four lines (S02's Options
// layout at 1440) and each position's figures onto two or three. Its keys keep the line under the figures.
const PRESETS = ['Trade', 'Two charts', 'P&L', 'Options'];
const WINDOWS = [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
];

for (const size of WINDOWS) {
  test(`desk at ${size.width}x${size.height}: a narrow Positions panel keeps one header line and one line per position`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    const found = {};
    for (const tab of PRESETS) {
      await layouts.getByRole('button', { name: tab, exact: true }).click();
      await expect(layouts.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'true');
      const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
      await expect(positions.locator('tbody tr')).toHaveCount(2);
      found[tab] = await positions.evaluate((list) => {
        const panel = list.getBoundingClientRect().width;
        // The words' line middles drawn in a row: one line when they all lie within 8px of each other.
        const lines = (cells) => {
          const middles = cells.flatMap((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.top + r.height / 2);
          });
          return Math.max(...middles) - Math.min(...middles) <= 8;
        };
        // Each heading stands over its own column's figures: their boxes share the column's span.
        const columns = [...list.querySelectorAll('thead th')]
          .filter((th) => th.getClientRects().length > 0)
          .flatMap((th, i) =>
            [...list.querySelectorAll(`tbody tr > td:nth-child(${i + 1})`)]
              .filter(
                (td) =>
                  Math.abs(td.getBoundingClientRect().left - th.getBoundingClientRect().left) > 0.5 ||
                  Math.abs(td.getBoundingClientRect().right - th.getBoundingClientRect().right) > 0.5,
              )
              .map((td) => `${th.textContent} over ${td.textContent}`),
          );
        const heads = [...list.querySelectorAll('thead th')].filter((th) => th.textContent.trim());
        // A heading cut short: its button narrower than its name, which then ends in "…" and keeps the name whole.
        const cut = heads
          .map((th) => th.querySelector('.lt-sort'))
          .filter((key) => key && key.scrollWidth > key.clientWidth + 0.5)
          .filter((key) => getComputedStyle(key).textOverflow !== 'ellipsis' || getComputedStyle(key).whiteSpace !== 'nowrap')
          .map((key) => key.textContent);
        return {
          narrow: panel < 93 * 16,
          header: lines(heads),
          rows: [...list.querySelectorAll('tbody tr')].map((tr) =>
            lines([...tr.children].filter((cell) => !['actions', 'keys'].includes(cell.dataset.cell))),
          ),
          misaligned: columns,
          cutWithoutEllipsis: cut,
        };
      });
    }
    // Every layout here puts the positions in a panel narrower than their one line (93rem) at both windows.
    const each = { narrow: true, header: true, rows: [true, true], misaligned: [], cutWithoutEllipsis: [] };
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, each])));
  });
}
