import { expect, test } from '@playwright/test';
import { openTradeDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the watchlist's head and list are S01's: no magnifier, no tabs, nothing before Market`, async ({
    page,
  }) => {
    await openTradeDesk(page, width, height, () => publishLiveFigures(page));
    const panel = page.locator('section.pd-panel[data-type="watchlist"]').first();
    const list = panel.getByTestId('perps-watchlist');
    await expect.soft(list.locator('tbody tr').first()).toBeVisible();
    await expect.soft(list.getByRole('row')).not.toHaveCount(3);

    const head = panel.locator(':scope > .pd-panel-head');
    const keys = await head
      .locator('.chrome-actions button')
      .evaluateAll((all) => all.filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label')));
    expect.soft(keys).toEqual(['Customise view', 'Add a market to Watchlist', 'Panel menu']);
    await expect.soft(panel.getByTestId('perps-market-search-open')).toHaveCount(0);
    await expect.soft(head.locator('.chrome-search, .pd-head-search')).toHaveCount(0);

    await expect.soft(list.getByTestId('perps-markets-tabs')).toHaveCount(0);
    await expect.soft(list.locator('.lt-table-key')).toHaveCount(0);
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
    expect.soft(seen.nameCut, said).toBe(false);
    expect.soft(seen.drawnBetween, said).toEqual([]);
    // Catches: the headings set further from the list's name than the desk's one title distance; no other test reads this gap
    expect.soft(seen.nameToHeads, said).toBeGreaterThanOrEqual(28);
    expect.soft(seen.nameToHeads, said).toBeLessThanOrEqual(30);
    expect.soft(seen.rankHeadDrawn, said).toBeGreaterThan(0);
    expect.soft(seen.rankIn, said).toBeCloseTo(10, 0);
    // Catches: the rank column narrower than S01's, so the market's words start nearer the ranks; no other test reads
    if (width === 1710) {
      expect.soft(seen.marketIn, said).toBeGreaterThanOrEqual(49);
      expect.soft(seen.marketIn, said).toBeLessThanOrEqual(51);
      expect.soft(seen.firstMarketIn, said).toBe(seen.marketIn);
    }

    await list.getByTestId('perps-watchlist-switch').click();
    const menu = page.getByTestId('perps-watchlist-menu');
    await expect.soft(menu.getByRole('menuitemradio')).toHaveText(['Perpetuals', 'Gainers', 'Losers', 'Favourites']);
    await menu.getByRole('menuitemradio', { name: 'Gainers' }).click();
    await expect.soft(list.getByTestId('perps-watchlist-switch')).toHaveText('Gainers');

    await head.getByRole('button', { name: 'Customise view' }).click();
    await expect.soft(page.getByRole('dialog', { name: /^Arrange/ })).toBeVisible();
  });
