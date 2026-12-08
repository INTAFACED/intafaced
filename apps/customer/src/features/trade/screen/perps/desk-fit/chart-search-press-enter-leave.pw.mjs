import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The chart's market search with a real mouse and keyboard: a press selects the name, so what is typed replaces it,
// also after Escape; Enter opens the first result; a press on the chart puts the open market's name back.
test('desk at 1440x900: the chart search takes typing on every press and Enter opens its first result', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps?symbol=BTC-PERP');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const field = chart.locator('input.chart-symbol');
  const list = page.getByTestId('perps-chart-search');
  await expect(field).toHaveValue('BTC-PERP');

  await field.click();
  await expect(list).toBeVisible();
  await page.keyboard.type('zzz');
  await expect(field).toHaveValue('zzz');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(field).toHaveValue('BTC-PERP');

  await field.click();
  await expect(list).toBeVisible();
  await page.keyboard.type('ethereum');
  await expect(field).toHaveValue('ethereum');
  await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('ETH-PERP');
  await expect(list).toBeHidden();

  await field.click();
  await page.keyboard.type('zzz');
  await expect(field).toHaveValue('zzz');
  await chart.locator('canvas').last().click();
  await expect(field).toHaveValue('ETH-PERP');
  await expect(list).toBeHidden();
});
