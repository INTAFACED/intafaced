import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The positions panel's tabs hold still under the pointer: the chosen one is larger, so a hover that shrank it moved it
// out from under the pointer and back, every frame, and no tab could be pressed.
test('desk at 1440x900: each tab of the positions panel holds still under the pointer and can be pressed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const blotter = page.getByTestId('venue-blotter');
  for (const name of ['History', 'Funding', 'Open orders', 'Positions']) {
    const tab = blotter.getByRole('button', { name, exact: true });
    await tab.click({ timeout: 5_000 });
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
  }
});
