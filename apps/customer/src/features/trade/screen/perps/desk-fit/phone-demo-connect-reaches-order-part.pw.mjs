import { node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test("desk at 390x844: the demo world's connect reaches the Order part, connects, and lands back on Chart", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const tabs = page.getByTestId('perps-phone-tabs');
  await expect(tabs.getByRole('button', { name: 'Chart', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await showPart(page, 'Order');
  await expect(page.getByTestId('perps-ticket')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect TEST Wallet' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect Demo Wallet' })).toHaveCount(0);
  await showPart(page, 'Positions');
  await expect(
    page.getByTestId('perps-blotter').getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first(),
  ).toBeVisible();
});
