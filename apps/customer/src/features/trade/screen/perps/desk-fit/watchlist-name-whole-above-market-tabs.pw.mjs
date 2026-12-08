import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// S01 and S28: with more perpetuals than the column shows, the watchlist's name and its switcher stay whole on
// their own line; All, Favourites, Gainers and Losers start below them and never clip the name.
test('desk at 1440x900: the Perpetuals name stays whole above the market tabs with a long list (#14651)', async ({ page }) => {
  await openDesk(page, 1440, 900, () => publishLiveFigures(page));
  const list = page.getByTestId('perps-watchlist').first();
  await expect(list.getByRole('row')).not.toHaveCount(3);
  const switcher = list.getByTestId('perps-watchlist-switch');
  await expect(switcher).toHaveText(/Perpetuals/);
  const name = await switcher.locator('[data-panel-title]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { bottom: r.bottom, cut: el.scrollHeight > el.clientHeight + 0.5 };
  });
  const head = await switcher.evaluate((el) => el.parentElement.getBoundingClientRect().bottom);
  const tabs = await list.getByTestId('perps-markets-tabs').evaluate((el) => el.getBoundingClientRect().top);
  expect(name.cut).toBe(false);
  expect(name.bottom).toBeLessThanOrEqual(head + 0.5);
  expect(name.bottom, `the name ends at ${name.bottom}, the tabs start at ${tabs}`).toBeLessThanOrEqual(tabs + 0.5);
});
