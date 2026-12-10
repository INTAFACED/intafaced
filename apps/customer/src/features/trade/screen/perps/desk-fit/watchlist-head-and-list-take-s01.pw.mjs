// The redesign's workspace picture (S01, issue 12921, finding 7 of the picture review on 62bb771), in a production build
// on the demo world (perps-fit.playwright.config.mjs): the watchlist's head holds its link square, a "+" and ⋮, and no
// magnifier; under the list's name the column headings follow at once, with no All/Favourites/Gainers/Losers row, and
// nothing is drawn before Market but the ranks. The name's switcher holds the venue's list, Gainers, Losers and
// Favourites; the table's settings key sits in the head, as on Recent orders and Positions; and the name stays whole
// above the headings with a long list. Checked on the Trade layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the watchlist's head and list are S01's: no magnifier, no tabs, nothing before Market`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    const panel = page.locator('section.pd-panel[data-type="watchlist"]').first();
    const list = panel.getByTestId('perps-watchlist');
    await expect(list.locator('tbody tr').first()).toBeVisible();
    await expect(list.getByRole('row')).not.toHaveCount(3);

    // The head: its keys, in order, and no magnifier.
    const head = panel.locator(':scope > .pd-panel-head');
    const keys = await head
      .locator('.chrome-actions button')
      .evaluateAll((all) => all.filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label')));
    expect(keys).toEqual(['Customise view', 'Add a market to Watchlist', 'Panel menu']);
    await expect(panel.getByTestId('perps-market-search-open')).toHaveCount(0);
    await expect(head.locator('.chrome-search, .pd-head-search')).toHaveCount(0);

    // The list: no tabs, no key over the rank heading, the name whole and the headings straight under it.
    await expect(list.getByTestId('perps-markets-tabs')).toHaveCount(0);
    await expect(list.locator('.lt-table-key')).toHaveCount(0);
    const seen = await list.evaluate((el) => {
      const panel = el.closest('[data-type="watchlist"]').getBoundingClientRect();
      const title = el.querySelector('[data-panel-title]');
      const words = (node) => {
        const r = document.createRange();
        r.selectNodeContents(node);
        return r.getBoundingClientRect();
      };
      const name = words(title);
      const headRow = el.querySelector('thead tr');
      const market = headRow.querySelectorAll('th')[1];
      const marketWords = words(market.querySelector('.lt-sort') ?? market);
      const rankHead = headRow.querySelector('th');
      const rank = words(el.querySelector('tbody tr td'));
      const between = [...el.querySelectorAll('*')].filter((n) => {
        const r = n.getBoundingClientRect();
        return (
          n.getClientRects().length > 0 &&
          r.top >= name.bottom - 0.5 &&
          r.bottom <= headRow.getBoundingClientRect().top + 0.5 &&
          r.height > 0
        );
      });
      return {
        nameCut: title.scrollHeight > title.clientHeight + 0.5 || title.scrollWidth > title.clientWidth + 0.5,
        nameToHeads: Math.round(marketWords.top + marketWords.height / 2 - (name.top + name.height / 2)),
        drawnBetween: between.map((n) => n.className || n.tagName),
        rankHeadDrawn:
          rankHead.textContent.trim() === '' ? 0 : words(rankHead).width * (parseFloat(getComputedStyle(rankHead).fontSize) > 0),
        rankIn: Math.round(rank.left - panel.left),
        marketIn: Math.round(marketWords.left - panel.left),
        firstMarketIn: Math.round(
          words(el.querySelector('tbody tr td:nth-child(2) .lt-market-full') ?? el.querySelectorAll('tbody tr td')[1]).left - panel.left,
        ),
      };
    });
    const said = JSON.stringify(seen);
    expect(seen.nameCut, said).toBe(false);
    expect(seen.drawnBetween, said).toEqual([]);
    // Catches: the headings set closer under the list's name than S01 sets them; no other test reads this gap. S01 at
    // 1710, measured on its ink: 41.25 from the name's middle to the headings' (Recent orders, by the same measure, 42.25
    // in S01 and 42.5 here).
    expect(seen.nameToHeads, said).toBeGreaterThanOrEqual(41);
    expect(seen.nameToHeads, said).toBeLessThanOrEqual(42);
    expect(seen.rankHeadDrawn, said).toBe(0);
    expect(seen.rankIn, said).toBeGreaterThanOrEqual(12);
    // Catches: the rank column narrower than S01's, so the market's words start nearer the ranks; no other test reads
    // where they start. S01 at 1710, on its ink: "Symbol" and "AAOI" 49.5 in from the panel's edge.
    if (width === 1710) {
      expect(seen.marketIn, said).toBeGreaterThanOrEqual(49);
      expect(seen.marketIn, said).toBeLessThanOrEqual(51);
      expect(seen.firstMarketIn, said).toBe(seen.marketIn);
    }

    // The name's switcher holds what the tabs held; Gainers picked shows Gainers.
    await list.getByTestId('perps-watchlist-switch').click();
    const menu = page.getByTestId('perps-watchlist-menu');
    await expect(menu.getByRole('menuitemradio')).toHaveText(['Perpetuals', 'Gainers', 'Losers', 'Favourites']);
    await menu.getByRole('menuitemradio', { name: 'Gainers' }).click();
    await expect(list.getByTestId('perps-watchlist-switch')).toHaveText('Gainers');

    // The head's settings key still arranges the list.
    await head.getByRole('button', { name: 'Customise view' }).click();
    await expect(page.getByRole('dialog', { name: /^Arrange/ })).toBeVisible();
  });
