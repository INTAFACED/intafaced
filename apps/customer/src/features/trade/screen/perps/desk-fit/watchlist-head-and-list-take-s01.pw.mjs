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
    await expect(list.locator('tbody tr').first()).toBeVisible();
    await expect(list.getByRole('row')).not.toHaveCount(3);

    const head = panel.locator(':scope > .pd-panel-head');
    const keys = await head
      .locator('.chrome-actions button')
      .evaluateAll((all) => all.filter((b) => b.getClientRects().length > 0).map((b) => b.getAttribute('aria-label')));
    expect(keys).toEqual(['Customise view', 'Add a market to Watchlist', 'Panel menu']);
    await expect(panel.getByTestId('perps-market-search-open')).toHaveCount(0);
    await expect(head.locator('.chrome-search, .pd-head-search')).toHaveCount(0);

    await expect(list.getByTestId('perps-markets-tabs')).toHaveCount(0);
    await expect(list.locator('.lt-table-key')).toHaveCount(0);
    const seen = await list.evaluate((el) => {
      const section = el.closest('[data-type="watchlist"]');
      const panel = section.getBoundingClientRect();
      const title = section.querySelector('.pd-panel-head [data-panel-title]');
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
          r.height > 1 &&
          r.width > 1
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
    // Catches: the headings set further from the list's name than the head and one 24px row put them; no other test reads this gap
    expect(seen.nameToHeads, said).toBeGreaterThanOrEqual(27);
    expect(seen.nameToHeads, said).toBeLessThanOrEqual(30);
    expect(seen.rankHeadDrawn, said).toBeGreaterThan(0);
    expect(seen.rankIn, said).toBeCloseTo(10, 0);
    // Catches: the rank column narrower than S01's, so the market's words start nearer the ranks; no other test reads
    if (width === 1710) {
      expect(seen.marketIn, said).toBeGreaterThanOrEqual(49);
      expect(seen.marketIn, said).toBeLessThanOrEqual(51);
      expect(seen.firstMarketIn, said).toBe(seen.marketIn);
    }

    await head.getByTestId('perps-watchlist-switch').click();
    const menu = page.getByTestId('perps-watchlist-menu');
    await expect(menu.getByRole('menuitemradio')).toHaveText(['Perpetuals', 'Gainers', 'Losers', 'Favourites']);
    await menu.getByRole('menuitemradio', { name: 'Gainers' }).click();
    await expect(head.getByTestId('perps-watchlist-switch')).toHaveText('Gainers');

    await head.getByRole('button', { name: 'Customise view' }).click();
    await expect(page.getByRole('dialog', { name: /^Arrange/ })).toBeVisible();
  });
