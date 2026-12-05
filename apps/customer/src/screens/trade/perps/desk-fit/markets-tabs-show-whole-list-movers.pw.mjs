import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Issue 13043: the Markets panel's tabs (All, Favourites, Gainers, Losers) show whole on one line under the list's name,
// at a computer's size and on a phone, and Gainers and Losers list the perpetuals that rose or fell over 24 hours.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: the Markets tabs show whole on one line, and Gainers and Losers list the day's movers`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    // A phone shows one part of the desk at a time, the chart first: the Markets part is pressed to show the list.
    if (width < 1024) await showPart(page, 'Markets');
    const panel = page.getByTestId('perps-watchlist');
    const tabs = panel.getByRole('group', { name: 'Which markets to list', exact: true });
    await tabs.scrollIntoViewIfNeeded();
    await expect(tabs).toBeVisible();
    const keys = tabs.getByRole('button');
    await expect(keys).toHaveText(['All', 'Favourites', 'Gainers', 'Losers']);
    const box = (await panel.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const tops = new Set();
    for (const key of await keys.all()) {
      const at = await key.boundingBox();
      expect(at, 'each tab is drawn').not.toBeNull();
      expect(at.x).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(await key.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'its word is whole').toBe(true);
      tops.add(Math.round(at.y));
    }
    expect(tops.size, 'the tabs sit on one line').toBe(1);
    await expect(tabs.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true');

    const listed = () => panel.locator('tbody tr[data-symbol]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol')));
    // The demo world's day: ETH-PERP up 3.89%, BTC-PERP down 5.98%, the simulator's perpetuals up 14.29%.
    await tabs.getByRole('button', { name: 'Gainers' }).click();
    await expect(tabs.getByRole('button', { name: 'Gainers' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(listed).toContain('ETH-PERP');
    expect(await listed()).not.toContain('BTC-PERP');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/markets-gainers-${width}.png` });
    await tabs.getByRole('button', { name: 'Losers' }).click();
    await expect.poll(listed).toEqual(['BTC-PERP']);
  });
}
