import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// With a position open, what every stop and every target would make or lose, and the key that flattens everything, lie
// inside the account panel as it opens (J-derivatives-32 #1: "at the top").
test('desk at 1440x900: the stop and target totals and Flatten show whole in the account panel with nothing scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const panel = page.getByTestId('perps-account');
  await expect(panel.getByTestId('venue-risk-targets')).toBeAttached();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/account-totals-1440.png` });
  const seen = await panel.evaluate((box) => {
    const body = box.querySelector('.pd-panel-body');
    return {
      scrolled: body.scrollTop,
      bottom: body.getBoundingClientRect().bottom,
      parts: ['[data-testid="venue-risk-stops"]', '[data-testid="venue-risk-targets"]', '.xd-hold'].map((id) => ({
        id,
        bottom: box.querySelector(id).getBoundingClientRect().bottom,
      })),
    };
  });
  expect(seen.scrolled).toBe(0);
  for (const one of seen.parts) expect(one.bottom, `${one.id}: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(seen.bottom + 0.5);
});
