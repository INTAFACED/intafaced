import { OWN_DESK, connectDeskWallet, keepOwnDesk, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const PRESETS = [OWN_DESK, 'Two charts', 'P&L', 'Options'];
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
    await keepOwnDesk(page);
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
        const lines = (cells) => {
          const middles = cells.flatMap((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.top + r.height / 2);
          });
          return Math.max(...middles) - Math.min(...middles) <= 8;
        };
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
    const each = { narrow: true, header: true, rows: [true, true], misaligned: [], cutWithoutEllipsis: [] };
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, each])));
  });
}
