import { publishLiveFigures, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The markets column at a 1440x900 computer, as the desk opens, shows each market's day whole (issue 12733): Market, its
// change in money and percent, Mark and Volume each lie inside the column's visible box with nothing scrolled, and no
// header's words are cut, with the figures a running venue publishes in the rows, not only the demo world's unpublished
// dashes. The other figures, Funding and Open interest among them, scroll in whole.
test('desk at 1440x900: the markets column shows Market, 24h chg, 24h %, Mark and Volume whole, the rest scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const markets = page.getByTestId('venue-contract-list');
  const table = markets.getByRole('grid', { name: 'Markets' });
  await expect(table.getByRole('row').nth(1)).toBeVisible();
  // The live figures are drawn: the widths below are measured with them in the rows.
  await expect(table.getByRole('row').filter({ hasText: 'BTC-PERP' })).toContainText('59,990');
  await expect(table.getByRole('row').filter({ hasText: 'ETH-PERP' })).toContainText('912.3M');
  await expect(table.getByRole('row').filter({ hasText: 'XDEV-PERP' })).toContainText('11');

  const measure = (column) => {
    const region = column.querySelector('.lt-table-scroll') ?? column;
    const r = region.getBoundingClientRect();
    return {
      scrolled: region.scrollLeft,
      regionStart: r.left,
      regionEnd: r.right,
      cells: [...column.querySelectorAll('thead th')].map((th) => {
        const box = th.getBoundingClientRect();
        // The header's words, measured as drawn: a range over its text, so a sort button's own clipping counts too.
        const range = document.createRange();
        range.selectNodeContents(th);
        const words = range.getBoundingClientRect();
        const clipped = [th, ...th.querySelectorAll('*')].some((el) => el.scrollWidth > el.clientWidth + 0.5);
        return { text: th.textContent.trim(), start: box.left, end: box.right, wordsEnd: words.right, clipped };
      }),
    };
  };
  const whole = (heads, text) => {
    const cell = heads.cells.find((c) => c.text === text);
    expect(cell, `${text} header: ${JSON.stringify(heads)}`).toBeTruthy();
    expect(cell.clipped, `${text} header's words cut: ${JSON.stringify(heads)}`).toBe(false);
    expect(cell.start, `${text} header starts in view: ${JSON.stringify(heads)}`).toBeGreaterThanOrEqual(heads.regionStart - 0.5);
    expect(cell.end, `${text} header ends in view: ${JSON.stringify(heads)}`).toBeLessThanOrEqual(heads.regionEnd + 0.5);
    expect(cell.wordsEnd, `${text} header's words end in view: ${JSON.stringify(heads)}`).toBeLessThanOrEqual(heads.regionEnd + 0.5);
  };
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/watchlist-1440.png` });
  const opened = await markets.evaluate(measure);
  expect(opened.scrolled).toBe(0);
  for (const text of ['Market', '24h chg', '24h %', 'Mark', 'Volume']) whole(opened, text);
  // The figures read as they come on screen widen their columns, so the end moves until they are drawn.
  await expect(async () => {
    await markets.getByRole('region', { name: 'Markets' }).evaluate((region) => region.scrollTo({ left: region.scrollWidth }));
    const scrolled = await markets.evaluate(measure);
    for (const text of ['Funding', 'Open interest']) whole(scrolled, text);
  }).toPass({ timeout: 10_000 });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/watchlist-1440-end.png` });
});
