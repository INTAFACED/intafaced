import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

/** Each panel head's search cell: what it shows and whether a divider closes it. */
const cells = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.pd-panel')].flatMap((panel) => {
      const search = panel.querySelector(':scope > .pd-panel-head > .pd-head-search');
      if (!search || !search.getClientRects().length) return [];
      const style = getComputedStyle(search);
      return [
        {
          type: panel.dataset.type,
          narrowed: search.querySelector('.pd-narrowed')?.textContent.trim() ?? null,
          divider: style.borderInlineEndStyle === 'solid' && style.borderInlineEndWidth === '1px',
        },
      ];
    }),
  );

/** A head's search shows a market when it is the chart's, the asset's or the chain's name, or a list narrowed to one. */
const showsMarket = (c) => ['chart', 'asset', 'option-chain'].includes(c.type) || c.narrowed !== null;

// Issue 12921 (finding 6 of the picture review on 62bb771): in the redesign's workspace picture (S01) a head's search cell
// is closed by a divider only when it shows a market: the chart's "SPCX", Positions' "AAOI ×". Recent orders' search,
// a magnifier alone, has no divider after it. Ours drew one after every magnifier.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: a head's search cell is closed by a divider only when it shows a market (#12921)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const layouts = page.getByRole('navigation', { name: 'Layouts' });
    const seen = new Set();
    for (const tab of ['Trade', 'Options', 'Scanner']) {
      await layouts.getByRole('button', { name: tab, exact: true }).click();
      await expect(layouts.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId('perps-chart').locator('.pd-head-search')).toBeVisible();
      for (const c of await cells(page)) {
        seen.add(`${showsMarket(c) ? 'market' : 'blank'}:${c.type}`);
        expect(c.divider, `${tab}: ${JSON.stringify(c)}`).toBe(showsMarket(c));
      }
    }
    expect([...seen], 'the layouts hold both kinds of head').toEqual(
      expect.arrayContaining(['market:chart', 'blank:orders', 'blank:positions']),
    );

    // Narrowed to one market, Positions' search shows "ETH ×", and the divider closes it.
    await layouts.getByRole('button', { name: 'Trade', exact: true }).click();
    const positions = page.locator('.pd-panel[data-type="positions"]').first();
    const field = positions.locator('.pd-head-search input');
    await positions.locator('.pd-head-search [data-part="before"] label').click();
    await field.fill('ETH');
    await field.press('Enter');
    await expect(positions.locator('.pd-narrowed')).toBeVisible();
    const after = (await cells(page)).filter((c) => c.type === 'positions');
    expect(
      after.some((c) => c.narrowed !== null && c.divider),
      JSON.stringify(after),
    ).toBe(true);
  });
}
