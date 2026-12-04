import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The positions panel at a 1440x900 computer, as the desk opens: the open position's close controls (its percentage
// field and its Close key) lie wholly inside the positions table's visible box, with nothing scrolled sideways.
test('desk at 1440x900: the open position shows its Close key and its percentage field with nothing scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  const row = positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await expect(row).toBeVisible();
  const close = row.getByTestId('venue-close');
  await expect(close.getByRole('button', { name: /^Close \d+%$/ })).toBeVisible();

  const fit = await positions.evaluate((panel) => {
    const region = panel.querySelector('.lt-table-scroll') ?? panel;
    const r = region.getBoundingClientRect();
    const control = panel.querySelector('tr[data-symbol="BTC-PERP"] [data-testid="venue-close"]');
    const box = (el) => {
      const b = el.getBoundingClientRect();
      return { start: b.left, end: b.right };
    };
    return {
      scrolled: region.scrollLeft,
      regionStart: r.left,
      regionEnd: r.right,
      field: box(control.querySelector('input')),
      key: box(control.querySelector('button')),
    };
  });
  expect(fit.scrolled).toBe(0);
  for (const [name, part] of [
    ['percentage field', fit.field],
    ['Close key', fit.key],
  ]) {
    expect(part.start, `${name} starts in view: ${JSON.stringify(fit)}`).toBeGreaterThanOrEqual(fit.regionStart - 0.5);
    expect(part.end, `${name} ends in view: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.regionEnd + 0.5);
  }
});
