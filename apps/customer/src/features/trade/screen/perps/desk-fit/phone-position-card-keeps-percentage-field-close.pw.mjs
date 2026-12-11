import { node, showPart, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 390x844: a position card keeps its percentage field and its Close key on one row', async ({ page }) => {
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

  const close = page.getByTestId('perps-blotter').locator('tr[data-symbol="BTC-PERP"] [data-testid="venue-close"]');
  await expect(close.getByRole('button', { name: /^Close \d+%$/ })).toBeVisible();
  const field = await close.locator('input').boundingBox();
  const key = await close.getByRole('button', { name: /^Close \d+%$/ }).boundingBox();
  expect(key.x, JSON.stringify({ field, key })).toBeGreaterThanOrEqual(field.x + field.width - 0.5);
  expect(Math.min(field.y + field.height, key.y + key.height) - Math.max(field.y, key.y)).toBeGreaterThan(0);
  const past = await page
    .getByTestId('perps-blotter')
    .locator('tr[data-symbol="BTC-PERP"]')
    .evaluate(
      (row) =>
        Math.max(...[...row.querySelectorAll('button')].map((b) => b.getBoundingClientRect().bottom)) - row.getBoundingClientRect().bottom,
    );
  expect(past).toBeLessThanOrEqual(0);
});
