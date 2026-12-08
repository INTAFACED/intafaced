// The redesign's workspace picture (S01, issue 12921), in a production build on the demo world
// (perps-fit.playwright.config.mjs): the Perpetuals list's head carries a "+" just before its ⋮, and, as his page has
// under its rows (the reference app at its pinned commit), a 40px "+ Add" row at its foot. On the desk that "+" is the list's own add key: its mark 12 wide (S01 at 2×: 735 to 758) in
// the ⋮'s grey, its middle 28 before the ⋮'s (⋮ at 801 to 804) and level with it. Pressed, it opens the search that adds
// a market to the list; so does the foot's row. Checked on the Trade layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the Perpetuals list's + sits in its head, before ⋮, and adds to the list`, async ({ page }) => {
    await openDesk(page, width, height);
    const panel = page.locator('section.pd-panel[data-type="watchlist"]').first();
    await expect(panel.getByRole('grid', { name: 'Markets' })).toBeVisible();
    const head = panel.locator(':scope > .pd-panel-head');
    const add = head.getByTestId('perps-watchlist-add');
    await expect(add).toHaveCount(1);
    await expect(panel.locator('.pd-panel-body [data-testid="perps-watchlist-add"]')).toHaveCount(0);
    const drawn = await head.evaluate((h) => {
      const key = h.querySelector('[data-testid="perps-watchlist-add"]');
      const menu = h.querySelector('.chrome-actions > .chrome-btn:last-child');
      const lines = [...key.querySelectorAll('svg path')].map((p) => p.getBoundingClientRect());
      const k = key.getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      // The next key the head draws after the + is the ⋮.
      const keys = [...h.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
      return {
        beforeMenu: keys[keys.indexOf(key) + 1] === menu,
        gap: Math.round(m.left + m.width / 2 - (k.left + k.width / 2)),
        level: Math.abs(m.top + m.height / 2 - (k.top + k.height / 2)) <= 1,
        mark: Math.round(Math.max(...lines.map((r) => r.right)) - Math.min(...lines.map((r) => r.left))),
        grey: getComputedStyle(key).color === getComputedStyle(menu).color,
      };
    });
    expect(drawn).toEqual({ beforeMenu: true, gap: 28, level: true, mark: 12, grey: true });

    // Pressed, it opens the search that adds a market to the list.
    await add.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pdm-search')).toHaveCount(0);

    // The foot's "+ Add": one row, 40px tall with square corners, under the list's rows; pressed, the same search.
    const foot = panel.locator('.pd-panel-body').getByTestId('perps-watchlist-add-foot');
    await expect(foot).toHaveCount(1);
    expect(
      await foot.evaluate((e) => ({
        height: Math.round(e.getBoundingClientRect().height),
        corners: getComputedStyle(e).borderTopLeftRadius,
        words: e.innerText.trim(),
      })),
    ).toEqual({ height: 40, corners: '0px', words: 'Add' });
    await foot.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
  });
