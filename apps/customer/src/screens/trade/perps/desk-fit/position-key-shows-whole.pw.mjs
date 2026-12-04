import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Every key on a position's own row lies inside the positions panel, none cut at its edge: the narrow column of the
// default layout at 1440 wide, and Chart focus at 1440 and at 1920.
for (const { width, height, tab } of [
  { width: 1440, height: 900, tab: 'Trade' },
  { width: 1440, height: 900, tab: 'Chart focus' },
  { width: 1920, height: 1080, tab: 'Chart focus' },
])
  test(`desk at ${width}x${height}, ${tab}: every position key shows whole`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: tab, exact: true }).click();
    const panel = page.getByTestId('perps-blotter');
    await expect(panel.getByRole('button', { name: 'Reverse' }).first()).toBeVisible();
    const cut = await panel.evaluate((box) => {
      const edge = box.getBoundingClientRect();
      return [...box.querySelectorAll('tr[data-symbol] button')]
        .filter((key) => key.getClientRects().length > 0)
        .map((key) => ({ name: key.textContent, left: key.getBoundingClientRect().left, right: key.getBoundingClientRect().right }))
        .filter((key) => key.left < edge.left - 0.5 || key.right > edge.right + 0.5);
    });
    expect(cut).toEqual([]);
  });
