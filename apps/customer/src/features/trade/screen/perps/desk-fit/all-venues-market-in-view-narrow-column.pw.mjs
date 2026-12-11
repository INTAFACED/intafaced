import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13830: /trade/positions opens the desk on its Positions panel's All venues, which on Trade sits in the redesign's
// narrow last column (S01). At 1440x900 each row's market is its first cell, whole inside the table's region as it opens,
// on one line: the table scrolls sideways for the rest (J-derivatives-05 #1).
test('desk at 1440x900: All venues in Trade’s narrow column shows each row’s market first, in view, on one line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/positions');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const table = page.getByTestId('positions-all');
  await expect(table.locator('tbody tr:not([data-row="total"])').first()).toBeAttached({ timeout: 15_000 });
  const seen = await table.evaluate((root) => {
    const region = root.querySelector('table').parentElement;
    const box = region.getBoundingClientRect();
    return {
      narrow: box.width < 480,
      heads: [...root.querySelectorAll('thead th')].map((th) => th.textContent.trim()).slice(0, 3),
      markets: [...root.querySelectorAll('tbody [data-cell="market"]')].map((cell) => {
        const r = cell.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(cell);
        return {
          text: cell.textContent.trim(),
          first: cell.parentElement.firstElementChild === cell,
          inView: r.left >= box.left - 1 && r.right <= box.right + 1,
          lines: range.getClientRects().length,
        };
      }),
    };
  });
  expect(seen.narrow, JSON.stringify(seen)).toBe(true);
  expect(seen.heads[0]).toBe('Market');
  expect(seen.markets.length).toBeGreaterThan(0);
  for (const one of seen.markets) expect(one, JSON.stringify(seen)).toMatchObject({ first: true, inView: true, lines: 1 });
});
