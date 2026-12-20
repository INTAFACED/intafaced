import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Catches the ultrawide scanners pushing the ticket below the fold. A fresh narrow layout has no scanners.
test('desk at 5120x1440: narrowing Summit keeps the trading panels together and widening restores the comparisons', async ({ page }) => {
  const wide = { width: 5120, height: 1440 };
  await openDesk(page, wide.width, wide.height, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page, { more: true });
  });
  const frame = page.getByTestId('perps-frame');
  const charts = frame.locator('.sm-cell[data-kind="chart"]');
  const symbols = () => charts.locator('input[role="combobox"]').evaluateAll((inputs) => inputs.map((input) => input.value));
  const size = page.getByTestId('perps-ticket').getByRole('textbox', { name: /^Size/ });
  await expect.poll(async () => new Set(await symbols()).size).toBe(7);
  const original = await symbols();
  await size.fill('0.03');

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await page.getByTestId('perps-chart').boundingBox())?.width).toBeGreaterThan(448);
  for (const kind of ['order-entry', 'depth', 'positions']) {
    await expect(frame.locator(`.sm-cell[data-kind="${kind}"]`)).toBeInViewport({ ratio: 0.98 });
  }
  await expect(size).toHaveValue('0.03');
  await expect(charts).toHaveCount(7);
  await charts.last().scrollIntoViewIfNeeded();
  await expect(charts.last()).toBeInViewport({ ratio: 0.95 });

  await page.setViewportSize(wide);
  await expect.poll(symbols).toEqual(original);
  await expect(charts.last()).toBeInViewport({ ratio: 0.98 });
  await expect(size).toHaveValue('0.03');
});
