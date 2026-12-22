import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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
        const region = list.querySelector('.lt-table-scroll').getBoundingClientRect();
        return [...list.querySelectorAll('tbody tr')].map((tr) => {
          const keys = [...tr.querySelectorAll('td[data-cell="keys"] button')].filter((b) => b.getClientRects().length > 0);
          const tops = keys.map((b) => Math.round(b.getBoundingClientRect().top));
          const box = tr.querySelector('[data-testid="venue-close"]');
          const close = [...box.querySelectorAll('input, button')].map((one) => one.getBoundingClientRect());
          const ends = keys.map((b) => b.getBoundingClientRect());
          return {
            keys: keys.length > 0,
            oneLine: Math.max(...tops) - Math.min(...tops) <= 1,
            seen: keys
              .filter((b) => b.getBoundingClientRect().left < region.left - 0.5 || b.getBoundingClientRect().right > region.right + 0.5)
              .map((b) => b.textContent),
            closeOneLine: Math.max(...close.map((b) => b.top)) - Math.min(...close.map((b) => b.top)) <= 1,
            closeWhole: close.every((b) => b.width > 0 && b.left >= region.left - 0.5 && b.right <= region.right + 0.5),
            closeClear: close.every((c) => ends.every((b) => c.left >= b.right - 0.5 || c.top >= b.bottom - 0.5)),
          };
        });
      });
    }
    const each = { keys: true, oneLine: true, seen: [], closeOneLine: true, closeWhole: true, closeClear: true };
    expect(found).toEqual(Object.fromEntries(PRESETS.map((tab) => [tab, [each, each]])));
  });
}
