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
    const later = await page
      .waitForFunction(
        ([selector, first]) => {
          const tops = [...document.querySelectorAll(selector)].map((one) => Math.round(one.getBoundingClientRect().top));
          if (Math.min(...tops) === first) return false;
          const words = [0.01, 0.2, 0.5, 0.8].map((at) =>
            document
              .elementsFromPoint(innerWidth * at, 62)
              .slice(0, 4)
              .map((el) => `${el.tagName}.${el.className}#${el.getAttribute('data-testid')} ${Math.round(el.getBoundingClientRect().top)}-${Math.round(el.getBoundingClientRect().bottom)} ${el.textContent.slice(0, 120)}`),
          );
          return JSON.stringify({ tops, words, room: document.querySelector('.pd-room').parentElement.outerHTML.slice(0, 200) });
        },
        [PANELS, Math.min(...left.map((one) => Number(one.split(' ')[1])))],
        { timeout: 12_000 },
      )
      .then((seen) => seen.jsonValue())
      .catch(() => null);
    if (later) {
      console.log('DEBUG moved', later);
      if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/moved-${width}-${test.info().repeatEachIndex}.png` });
    }

    let answer;
    const answered = new Promise((done) => (answer = done));
    await page.route(/\/assets\/index-[^/]*\.js$/, async (route) => {
      await answered;
      await route.fallback();
    });
    await page.reload({ waitUntil: 'commit' });
    await expect.poll(() => boxesOf(page, '#desk-outline > :not(:first-child)')).toEqual(left);
    if (process.env.PERPS_FIT_SHOTS)
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/desk-outline-${width}.png`, animations: 'disabled' });

    answer();
    await expect(page.locator('#desk-outline')).toHaveCount(0);
    await expect(page.getByTestId('perps-chart').locator('canvas').first()).toBeVisible();
    expect(await boxesOf(page, PANELS)).toEqual(left);
    const moved = await page.evaluate(() => window.__moved.reduce((all, one) => all + one, 0));
    expect(moved, 'layout shift a trader can see').toBeLessThan(0.01);
  });
