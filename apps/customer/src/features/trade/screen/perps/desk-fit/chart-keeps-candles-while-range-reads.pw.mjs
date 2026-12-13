import { node, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
  const chart = page.getByTestId('perps-chart');
  const ranges = chart.getByTestId('perps-chart-ranges');
  await expect(ranges).toBeVisible();
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeVisible();

  let release = () => {};
  const held = new Promise((resolve) => (release = resolve));
  await page.route(/\/api\/v1\/venue\/(chart-)?candles\?.*interval=1h/, async (route) => {
    await held;
    await route.fallback();
  });
  const asked = page.waitForRequest(/\/api\/v1\/venue\/(chart-)?candles\?.*interval=1h/);
  await ranges.getByRole('button', { name: '1W, One week', exact: true }).click();
  await asked;

  await expect(ranges.getByRole('button', { pressed: true })).toHaveText('1W');
  await expect(plot.locator('canvas').first()).toBeVisible();
  await expect(chart.locator('.chart-body')).toHaveAttribute('aria-busy', 'true');
  await expect(chart.locator('.chart-body').getByRole('status')).toHaveText('Reading the venue…');

  release();
  await expect(chart.locator('.chart-body')).not.toHaveAttribute('aria-busy', 'true');
  await expect(chart.locator('.chart-body').getByRole('status')).toHaveCount(0);
  await expect(plot.locator('canvas').first()).toBeVisible();
});
