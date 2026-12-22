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
  // Catches: one missed read of the market list pushes every panel down under the pointer, and back up when it answers, or its words lie over the funding rate; each part is right alone.
  test(`desk at ${width}x${height}: a missed read of the markets is said in the market's row beside its figures, and no panel moves`, async ({
    page,
  }) => {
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
    const row = await page.locator('.sm-market').evaluate((el) => {
      const words = el.querySelector('[data-testid="venue-markets-unread"]').getBoundingClientRect();
      const line = el.querySelector('dl').getBoundingClientRect();
      const figures = [...el.querySelectorAll('dl > div')]
        .map((one) => ({ name: one.dataset.figure, box: one.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && box.top < line.bottom - 1);
      const whole = figures.filter(({ box }) => box.right <= Math.min(line.right, words.left) + 0.5);
      return { shown: figures.map(({ name }) => name), whole: whole.map(({ name }) => name) };
    });
    expect(row.whole, 'each figure is whole, beside the words').toEqual(row.shown);
    expect(row.shown).toContain('mark');
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/failed-read-${width}.png`, animations: 'disabled' });

    failing = false;
    await said.getByTestId('venue-markets-retry').click();
    await expect(said).toHaveCount(0);
    expect(await boxesOf(page)).toEqual(stood);
  });
