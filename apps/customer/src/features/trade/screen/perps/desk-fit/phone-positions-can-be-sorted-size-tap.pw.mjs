import { node, showPart, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// On a phone the positions stack as cards, and the headers they hide must still leave a sort key a finger can
// reach: the Qty key (the size; the redesign's name, issue 12900) is drawn on screen, a real tap (no force) lands on it,
// and the column turns sorted with its arrow.
test('desk at 390x844: the positions can be sorted by Qty with a tap (a real pointer click, no force)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await showPart(page, 'Positions');

  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  await expect(positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first()).toBeVisible();
  const size = positions.locator('thead').getByRole('button', { name: /^Qty/ });
  await size.scrollIntoViewIfNeeded();
  const box = await size.boundingBox();
  expect(box, 'the Qty sort key has a box on screen').not.toBeNull();
  // A key a finger can find: not clipped to nothing.
  expect(box.width).toBeGreaterThanOrEqual(16);
  expect(box.height).toBeGreaterThanOrEqual(16);
  await size.click({ timeout: 5_000 });
  const head = positions.locator('thead th').filter({ has: page.getByRole('button', { name: /^Qty/ }) });
  await expect(head).toHaveAttribute('aria-sort', 'descending');
  await expect(head.locator('.lt-arrow-down')).toHaveCount(1);
});
