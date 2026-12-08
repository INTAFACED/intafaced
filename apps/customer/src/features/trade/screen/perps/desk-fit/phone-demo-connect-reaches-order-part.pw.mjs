import { node, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13346: on a phone the desk shows one part at a time (issue 12942) and the Connect TEST Wallet key sits in the
// order ticket, on the Order part. The look gate and `pnpm shots` connect with connectDemoWallet alone, which found no
// key on the Chart part and returned, so the phone's shot of the desk drew no wallet. It connects there too, and puts
// the desk back on the part it landed on.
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
  await showPart(page, 'Positions');
  await expect(
    page.getByTestId('perps-blotter').getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first(),
  ).toBeVisible();
});
