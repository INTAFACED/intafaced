import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const boxesOf = (page) =>
  page
    .locator('.pd-room .pd-slot[data-panel] .pd-panel')
    .evaluateAll((parts) => parts.map((part) => Object.values(part.getBoundingClientRect().toJSON()).map(Math.round).join(' ')));

for (const [width, height] of [
  [1440, 900],
  [5120, 1440],
])
  // Catches: one missed read of the market list pushes every panel down under the pointer, and back up when it answers.
  test(`desk at ${width}x${height}: a missed read of the markets is said over the market's row, and no panel moves`, async ({ page }) => {
    let failing = false;
    await openDesk(page, width, height, () =>
      page.route(
        (url) => url.pathname === '/api/v1/venue/markets',
        (route) =>
          failing
            ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'TEST no answer' }) })
            : route.fallback(),
      ),
    );
    await expect(page.getByTestId('perps-chart').locator('canvas').first()).toBeVisible();
    const stood = await boxesOf(page);
    expect(stood.length).toBeGreaterThan(1);

    failing = true;
    const said = page.getByTestId('venue-markets-unread');
    await expect(said).toBeVisible();
    expect(await boxesOf(page)).toEqual(stood);
    await expect(said.getByTestId('venue-markets-retry')).toBeInViewport();
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/failed-read-${width}.png`, animations: 'disabled' });

    failing = false;
    await said.getByTestId('venue-markets-retry').click();
    await expect(said).toHaveCount(0);
    expect(await boxesOf(page)).toEqual(stood);
  });
