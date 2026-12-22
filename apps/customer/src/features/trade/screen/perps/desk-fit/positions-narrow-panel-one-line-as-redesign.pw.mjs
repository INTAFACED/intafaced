import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const PRESETS = ['Trade', 'Two charts', 'P&L', 'Options'];
const WINDOWS = [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
];

for (const size of WINDOWS) {
  test(`desk at ${size.width}x${size.height}: a narrow Positions panel names every figure it shows, by a heading straight above it or by its own label`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps?layout=trade');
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
          return middles.length === 0 || Math.max(...middles) - Math.min(...middles) <= 8;
        };
        const heads = [...list.querySelectorAll('thead th')];
        const drawn = (el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 1;
        const inset = (el, side) => parseFloat(getComputedStyle(el)[side]);
        const nameless = [...list.querySelectorAll('tbody tr > td')]
          .filter((td) => drawn(td) && td.textContent.trim() && !['actions', 'keys', 'more'].includes(td.dataset.cell))
          .filter((td) => td.cellIndex > 0 && td.dataset.side === undefined)
          .filter((td) => {
            const label = getComputedStyle(td, '::before').content;
            if (label.includes(td.dataset.label)) return false;
            const th = heads[td.cellIndex];
            const [a, b] = [td.getBoundingClientRect(), th.getBoundingClientRect()];
            return !drawn(th) || Math.abs(a.right - inset(td, 'paddingRight') - (b.right - inset(th, 'paddingRight'))) > 0.5;
          })
          .map((td) => `${td.dataset.label} ${td.textContent}`);
        const cut = heads
          .filter(drawn)
          .map((th) => th.querySelector('.lt-sort'))
          .filter((key) => key && key.scrollWidth > key.clientWidth + 0.5)
          .filter((key) => getComputedStyle(key).textOverflow !== 'ellipsis' || getComputedStyle(key).whiteSpace !== 'nowrap')
          .map((key) => key.textContent);
        return {
          narrow: panel < 93 * 16,
          header: lines(heads.filter((th) => drawn(th) && th.textContent.trim())),
          rows: [...list.querySelectorAll('tbody tr')].map((tr) => lines([tr.cells[0], tr.querySelector('td[data-side]')])),
          nameless,
          cutWithoutEllipsis: cut,
        };
      });
    }
    const each = { narrow: true, header: true, rows: [true, true], nameless: [], cutWithoutEllipsis: [] };
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, each])));
  });
}
