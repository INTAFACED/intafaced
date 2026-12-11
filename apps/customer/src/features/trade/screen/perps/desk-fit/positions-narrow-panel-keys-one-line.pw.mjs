import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 12921 (finding 1 of the picture review on 62bb771): in a Positions panel narrower than a position's one line, the
// redesign's table (S01, S21) gives each position its figures' line and nothing stacked under it. Ours put the keys in the
// width of the first four columns, so Breakeven, Exit orders and Reverse broke onto two lines and the close control took a
// third: each position stood about 128 tall. Now the keys keep one line across the panel, every key whole and seen with
// nothing scrolled, and the close control the line under them.
const PRESETS = ['Trade', 'Options'];
const WINDOWS = [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
];

for (const size of WINDOWS) {
  test(`desk at ${size.width}x${size.height}: a narrow Positions panel keeps each position's keys on one line, all seen (#12921)`, async ({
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
        const region = list.querySelector('.lt-table-scroll').getBoundingClientRect();
        return [...list.querySelectorAll('tbody tr')].map((tr) => {
          const keys = [...tr.querySelectorAll('td[data-cell="keys"] button')].filter((b) => b.getClientRects().length > 0);
          const tops = keys.map((b) => Math.round(b.getBoundingClientRect().top));
          const close = tr.querySelector('td[data-cell="actions"]').getBoundingClientRect();
          return {
            keys: keys.length > 0,
            oneLine: Math.max(...tops) - Math.min(...tops) <= 1,
            seen: keys
              .filter((b) => b.getBoundingClientRect().left < region.left - 0.5 || b.getBoundingClientRect().right > region.right + 0.5)
              .map((b) => b.textContent),
            closeUnder: close.top >= Math.max(...keys.map((b) => b.getBoundingClientRect().bottom)) - 0.5,
          };
        });
      });
    }
    const each = { keys: true, oneLine: true, seen: [], closeUnder: true };
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, [each, each]])));
  });
}
