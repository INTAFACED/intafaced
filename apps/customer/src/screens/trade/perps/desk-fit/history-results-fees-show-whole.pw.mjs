import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// The positions panel's History shows a closed position's result, the venue's fee and our builder fee, and every fill's
// figures, whole inside the panel with nothing scrolled sideways.
for (const [width, height] of [
  [1440, 900],
  [1710, 985],
])
  test(`desk at ${width}x${height}: History shows every result and fee whole inside its panel`, async ({ page }) => {
    await openDesk(page, width, height);
    const blotter = page.getByTestId('venue-blotter');
    await blotter.getByRole('button', { name: 'History', exact: true }).click();
    const history = blotter.getByTestId('venue-history');
    await expect(history.locator('tr[data-fill]').first()).toBeVisible();
    await expect(history.locator('tr[data-closed]').first()).toBeVisible();
    const tables = await history.evaluate((el) =>
      [...el.querySelectorAll('.lt-table-scroll')].map((region) => {
        const edge = region.getBoundingClientRect().right;
        const past = [...region.querySelectorAll('th, td')].filter((cell) => {
          const text = document.createRange();
          text.selectNodeContents(cell);
          return Math.max(cell.getBoundingClientRect().right, text.getBoundingClientRect().right) > edge + 0.5;
        });
        return { spill: region.scrollWidth - region.clientWidth, past: past.map((cell) => cell.textContent.trim()) };
      }),
    );
    expect(tables).toEqual([
      { spill: 0, past: [] },
      { spill: 0, past: [] },
    ]);
    if (process.env.PERPS_FIT_SHOTS) {
      await history.locator('tr[data-fill]').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/history-${width}.png` });
    }
  });
