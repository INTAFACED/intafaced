// The redesign's workspace picture (S01, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// the watchlist's heads follow its title at once (28px from the title's line to the heads' words), and its first column,
// the ranks, starts 16px inside the panel, under a heading that draws nothing. Ours left about 24px of empty space between
// All/Favourites/Gainers/Losers and the heads, and drew the table's settings key flush on the panel's edge, over "#".
// Now the heads start 8px under the tabs, the settings key's icon starts where the ranks do, its key clear of Market's heading, and
// "#" is still the rank column's spoken name. Checked on the Trade layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the markets list's heads follow its tabs, its settings key's icon where the ranks start`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const list = page.getByTestId('perps-watchlist').first();
    await expect(list.locator('tbody tr').first()).toBeVisible();
    await expect(list.getByRole('columnheader', { name: '#' })).toBeVisible();
    const seen = await list.evaluate((el) => {
      const box = (e) => e.getBoundingClientRect();
      const panel = box(el.closest('[data-type="watchlist"]'));
      const tabs = box(el.querySelector('.pdm-tabs'));
      const head = box(el.querySelector('thead tr'));
      const key = box(el.querySelector('.lt-table-tools[data-corner] .lt-table-key'));
      const icon = box(el.querySelector('.lt-table-tools[data-corner] .lt-table-key svg'));
      const rankHead = el.querySelector('thead th');
      const rank = el.querySelector('tbody tr td');
      const range = document.createRange();
      range.selectNodeContents(rank);
      const rankText = range.getBoundingClientRect();
      const market = el.querySelectorAll('thead th')[1].querySelector('.lt-sort') ?? el.querySelectorAll('thead th')[1];
      const marketWords = document.createRange();
      marketWords.selectNodeContents(market);
      const words = marketWords.getBoundingClientRect();
      return {
        gapUnderTabs: Math.round(head.top - tabs.bottom),
        iconIn: Math.round(icon.left - panel.left),
        rankIn: Math.round(rankText.left - panel.left),
        keyClearOfMarket: key.right <= words.left,
        rankHeadDrawn:
          rankHead.firstChild.nodeType === 3
            ? (() => {
                const r = document.createRange();
                r.selectNodeContents(rankHead.firstChild);
                return r.getBoundingClientRect().width;
              })()
            : -1,
      };
    });
    const said = JSON.stringify(seen);
    expect(seen.gapUnderTabs, said).toBeGreaterThanOrEqual(0);
    expect(seen.gapUnderTabs, said).toBeLessThanOrEqual(8);
    expect(seen.rankIn, said).toBeGreaterThanOrEqual(12);
    expect(Math.abs(seen.iconIn - seen.rankIn), said).toBeLessThanOrEqual(1);
    expect(seen.keyClearOfMarket, said).toBe(true);
    expect(seen.rankHeadDrawn, said).toBe(0);
  });
