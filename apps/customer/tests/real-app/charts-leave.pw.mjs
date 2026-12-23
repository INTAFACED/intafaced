// World: none
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { testPrices } from './test-prices.mjs';

// intafaced#13507: leaving the Charts page threw an uncaught "Object is disposed" for each chart on it. The library
// throws it on the frame after a part drawn on a chart reaches a chart already removed, so each check stays on Home for
// a few frames before it reads the page's errors.
// No market has a price on a stack without an exchange, so the page reads TEST prices: the bars only have to be drawn.
const charts = (page) => page.getByTestId('wc-host');

/** Every chart on the page has drawn its bars, with its default study on it. */
async function drawn(page, count) {
  await expect(charts(page)).toHaveCount(count);
  for (let i = 0; i < count; i += 1) {
    await expect
      .poll(async () => Number(await charts(page).nth(i).getAttribute('data-drawn-bars')), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect
      .poll(async () => Number(await charts(page).nth(i).getAttribute('data-study-panes')), { timeout: 30_000 })
      .toBeGreaterThan(0);
  }
}

for (const [layout, count] of [
  ['single', 1],
  ['grid', 4],
]) {
  test(`leaving the Charts page with ${count} chart${count === 1 ? '' : 's'} throws no error`, async ({ page, context }) => {
    await testPrices(context);
    await signUp(page, 'clv');
    await page.goto('/charts');
    await drawn(page, 1);
    if (count > 1) await page.getByRole('combobox', { name: /^Layout/ }).selectOption(layout);
    await drawn(page, count);

    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(charts(page)).toHaveCount(0);
    await page.evaluate(async () => {
      for (let i = 0; i < 10; i += 1) await new Promise((frame) => requestAnimationFrame(frame));
    });
    expect(errors, 'uncaught errors after leaving the Charts page').toEqual([]);
  });
}
