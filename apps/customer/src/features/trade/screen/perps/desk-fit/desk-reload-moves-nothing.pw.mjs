import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const boxesOf = (page, selector) =>
  page.locator(selector).evaluateAll((parts) =>
    parts
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
      .map(({ x, y, width, height }) => [x, y, width, height].map(Math.round).join(' '))
      .sort(),
  );
const PANELS = '.pd-room .pd-slot[data-panel] .pd-panel';

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: a reload shows the trader's own panels before the app loads, and nothing moves as it arrives`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.__moved = [];
      new PerformanceObserver((seen) => {
        for (const shift of seen.getEntries()) window.__moved.push(shift.value);
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await openDesk(page, width, height);
    await expect(page.getByTestId('perps-chart').locator('canvas').first()).toBeVisible();
    const left = await boxesOf(page, PANELS);
    expect(left.length).toBeGreaterThan(1);

    let answer;
    const answered = new Promise((done) => (answer = done));
    await page.route(/\/assets\/index-[^/]*\.js$/, async (route) => {
      await answered;
      await route.fallback();
    });
    await page.reload({ waitUntil: 'commit' });
    const seenHere = [];
    const kept = await page.evaluate(() => localStorage.getItem('intafaced.trade.desk.outline.v1'));
    try {
      await expect
        .poll(async () => {
          const now = await boxesOf(page, '#desk-outline > :not(:first-child)');
          if (seenHere.at(-1) !== JSON.stringify(now)) seenHere.push(JSON.stringify(now));
          return now;
        })
        .toEqual(left);
    } catch (problem) {
      const size = await page.evaluate(() => `${document.documentElement.getAttribute('data-product')} ${innerWidth}x${innerHeight}`);
      console.log('DEBUG left', JSON.stringify(left), 'SEEN', seenHere.join(' || '), 'KEPT', (kept ?? 'null').slice(0, 400), 'URL', page.url(), size);
      throw problem;
    }
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/desk-outline-${width}.png`, animations: 'disabled' });

    answer();
    await expect(page.locator('#desk-outline')).toHaveCount(0);
    await expect(page.getByTestId('perps-chart').locator('canvas').first()).toBeVisible();
    expect(await boxesOf(page, PANELS)).toEqual(left);
    const moved = await page.evaluate(() => window.__moved.reduce((all, one) => all + one, 0));
    expect(moved, 'layout shift a trader can see').toBeLessThan(0.01);
  });
