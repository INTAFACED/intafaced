import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13372: on a phone the desk's parts jumped as the chart's candles arrived, so a tap landed on the wrong thing.
test('desk at 390x844: signed in, it loads with a total layout shift of 0.1 or less, the candles arriving last', async ({ page }) => {
  await openDesk(page, 390, 844);
  await page.addInitScript(() => {
    window.__shifts = [];
    const keep = (entries) =>
      window.__shifts.push(...entries.map(({ value, sources }) => ({ value, moved: sources.map(({ node }) => node?.className) })));
    const watch = new PerformanceObserver((list) => keep(list.getEntries()));
    watch.observe({ type: 'layout-shift', buffered: true });
    window.__allShifts = () => {
      keep(watch.takeRecords());
      return window.__shifts;
    };
  });
  let answerCandles;
  const deskDrawn = new Promise((done) => (answerCandles = done));
  await page.route(/\/api\/v1\/venue\/.*candles/, async (route) => {
    await deskDrawn;
    await route.fallback();
  });
  await page.reload();
  await expect(page.getByTestId('venue-chart').getByRole('status').getByText('Reading the venue')).toBeVisible();
  await expect(page.getByTestId('perps-chart-foot')).toBeVisible();
  answerCandles();
  await expect(page.getByTestId('pc-host').locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('exit-line-entry')).toBeVisible();
  const shifts = await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(window.__allShifts())))),
  );
  expect(shifts.length, 'the browser reports layout shifts').toBeGreaterThan(0);
  const total = shifts.reduce((sum, { value }) => sum + value, 0);
  expect(total, JSON.stringify(shifts)).toBeLessThanOrEqual(0.1);
});
