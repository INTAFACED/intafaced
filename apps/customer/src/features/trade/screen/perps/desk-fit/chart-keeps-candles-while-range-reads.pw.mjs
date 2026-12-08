import { node, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// A range pressed while its candles are still being read: the last candles stay drawn, dimmed, under a
// "Reading the venue…" line, and the plot never goes empty; the new range is drawn once its candles arrive.
test('desk at 1440x900: pressing a range keeps the last candles on screen while the new ones are read (#13244)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  // The layout the beta walk used: the chart wide enough to show its ranges as a row of keys.
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
  const chart = page.getByTestId('perps-chart');
  const ranges = chart.getByTestId('perps-chart-ranges');
  await expect(ranges).toBeVisible();
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeVisible();

  // 1W reads hourly candles (chart-ranges.ts); that read is held back until the test lets it go.
  let release = () => {};
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\/api\/v1\/venue\/(chart-)?candles\?.*interval=1h/, async (route) => {
    await held;
    await route.fallback();
  });
  const asked = page.waitForRequest(/\/api\/v1\/venue\/(chart-)?candles\?.*interval=1h/);
  await ranges.getByRole('button', { name: '1W, One week', exact: true }).click();
  await asked;

  // While the read is held: the plot and its candles stay, marked as being read, with the loading line beside them.
  await expect(ranges.getByRole('button', { pressed: true })).toHaveText('1W');
  await expect(plot.locator('canvas').first()).toBeVisible();
  await expect(chart.locator('.chart-body')).toHaveAttribute('aria-busy', 'true');
  await expect(chart.locator('.chart-body').getByRole('status')).toHaveText('Reading the venue…');

  // The candles arrive: the new range is drawn and the loading line goes.
  release();
  await expect(chart.locator('.chart-body')).not.toHaveAttribute('aria-busy', 'true');
  await expect(chart.locator('.chart-body').getByRole('status')).toHaveCount(0);
  await expect(plot.locator('canvas').first()).toBeVisible();
});
