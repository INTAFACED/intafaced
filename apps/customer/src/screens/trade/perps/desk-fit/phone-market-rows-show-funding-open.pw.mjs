import { publishLiveFigures, node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// On a 390x844 phone (issue 12596): sorting Markets by Funding reorders the list, and each phone row still draws its
// Funding and Open interest figures inside the window with their column labels, never hidden behind the phone cutoff.
test('desk at 390x844: phone market rows show Funding and Open interest figures whole after sorting by Funding', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page, { 'XSTD-PERP': { openInterest: '0' } });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await showPart(page, 'Markets');

  const markets = page.getByTestId('venue-contract-list');
  const sorts = markets.getByRole('group', { name: 'Sort the list' });
  await expect(sorts.getByRole('button', { name: 'Funding', exact: true })).toBeVisible();
  await sorts.getByRole('button', { name: 'Funding', exact: true }).click();
  await expect(sorts.getByRole('button', { name: 'Funding', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Highest funding first: BTC-PERP (+0.00125%) ahead of ETH-PERP (-0.00125%).
  const symbols = await markets.locator('tbody tr[data-symbol]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')));
  expect(symbols.indexOf('BTC-PERP')).toBeGreaterThanOrEqual(0);
  expect(symbols.indexOf('ETH-PERP')).toBeGreaterThan(symbols.indexOf('BTC-PERP'));

  for (const [symbol, expected] of [
    ['BTC-PERP', { Funding: '0.00125%', 'Open interest': '1.7B' }],
    ['XSTD-PERP', { Funding: '0.00125%', 'Open interest': '0' }],
  ]) {
    const row = markets.locator(`tbody tr[data-symbol="${symbol}"]`);
    await row.scrollIntoViewIfNeeded();
    for (const [label, value] of Object.entries(expected)) {
      const cell = row.locator(`td[data-label="${label}"]`);
      await expect(cell, `${symbol} ${label} is visible on a phone`).toBeVisible();
      await expect(cell).toHaveText(value);
      const seen = await cell.evaluate((td) => {
        const r = td.getBoundingClientRect();
        const before = getComputedStyle(td, '::before').content;
        return {
          width: r.width,
          height: r.height,
          left: r.left,
          right: r.right,
          clipped: td.scrollWidth > td.clientWidth + 1,
          before,
        };
      });
      expect(seen.width, `${symbol} ${label} has width: ${JSON.stringify(seen)}`).toBeGreaterThan(20);
      expect(seen.height, `${symbol} ${label} has height: ${JSON.stringify(seen)}`).toBeGreaterThan(10);
      expect(seen.left, `${symbol} ${label} starts in view: ${JSON.stringify(seen)}`).toBeGreaterThanOrEqual(-0.5);
      expect(seen.right, `${symbol} ${label} ends in view: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(390.5);
      expect(seen.clipped, `${symbol} ${label} is not clipped: ${JSON.stringify(seen)}`).toBe(false);
      expect(seen.before, `${symbol} ${label} carries its label`).toBe(`"${label}"`);
    }
    // Visible cells in the row do not overlap one another.
    const overlaps = await row.evaluate((tr) => {
      const cells = [...tr.querySelectorAll('td')]
        .filter((td) => getComputedStyle(td).display !== 'none')
        .map((td) => ({ label: td.getAttribute('data-label'), box: td.getBoundingClientRect() }));
      const hit = [];
      for (let i = 0; i < cells.length; i += 1) {
        for (let j = i + 1; j < cells.length; j += 1) {
          const a = cells[i].box;
          const b = cells[j].box;
          const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (across > 1 && down > 1) hit.push(`${cells[i].label} × ${cells[j].label}`);
        }
      }
      return hit;
    });
    expect(overlaps, `${symbol} phone row cells drawn apart`).toEqual([]);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/markets-phone-390.png` });
});
