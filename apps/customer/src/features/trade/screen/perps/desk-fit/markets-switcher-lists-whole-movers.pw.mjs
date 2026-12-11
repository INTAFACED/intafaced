import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The Markets panel's list switcher holds the venue's perpetuals, Gainers, Losers and Favourites (S01 draws no tabs
// under the list's name): each choice shows whole in the panel, at a computer's size and on a phone, and Gainers and
// Losers list the perpetuals that rose or fell over 24 hours.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: the Markets switcher's lists show whole, and Gainers and Losers list the day's movers`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    // A phone shows one part of the desk at a time, the chart first: the Markets part is pressed to show the list.
    if (width < 1024) await showPart(page, 'Markets');
    const panel = page.getByTestId('perps-watchlist');
    const title = panel.getByTestId('perps-watchlist-switch');
    await title.scrollIntoViewIfNeeded();
    await title.click();
    const menu = panel.getByTestId('perps-watchlist-menu');
    const keys = menu.getByRole('menuitemradio');
    await expect(keys).toHaveText(['Perpetuals', 'Gainers', 'Losers', 'Favourites']);
    await expect(menu.getByRole('menuitemradio', { name: 'Perpetuals' })).toHaveAttribute('aria-checked', 'true');
    for (const key of await keys.all()) {
      const at = await key.boundingBox();
      expect(at, 'each choice is drawn').not.toBeNull();
      expect(at.x).toBeGreaterThanOrEqual(-0.5);
      expect(at.x + at.width).toBeLessThanOrEqual(width + 0.5);
      expect(await key.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'its word is whole').toBe(true);
    }

    const listed = () => panel.locator('tbody tr[data-symbol]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')));
    // The demo world's day: ETH-PERP up 3.89%, BTC-PERP down 5.98%, the simulator's perpetuals up 14.29%.
    await menu.getByRole('menuitemradio', { name: 'Gainers' }).click();
    await expect(title).toHaveText('Gainers');
    await expect.poll(listed).toContain('ETH-PERP');
    expect(await listed()).not.toContain('BTC-PERP');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/markets-gainers-${width}.png` });
    await title.click();
    await menu.getByRole('menuitemradio', { name: 'Losers' }).click();
    await expect.poll(listed).toEqual(['BTC-PERP']);
  });
}
