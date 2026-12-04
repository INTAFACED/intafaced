import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Every key on a position's own row shows whole and uncovered inside the positions panel once the row is scrolled to it:
// the narrow column of the default layout at 1440 wide, and Chart focus at 1440 and at 1920. The row is one line that
// scrolls sideways (the redesign, issue 12900), its Close key held at the end, so no key may sit under it.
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
    await expect(panel.getByRole('button', { name: 'Reverse' }).first()).toBeAttached();
    const keys = panel.locator('tr[data-symbol] button');
    const cut = [];
    for (let i = 0; i < (await keys.count()); i++) {
      const key = keys.nth(i);
      await key.scrollIntoViewIfNeeded();
      const seen = await key.evaluate((el) => {
        const box = el.closest('[data-testid="perps-blotter"]').getBoundingClientRect();
        const b = el.getBoundingClientRect();
        const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        const whole = b.left >= box.left - 0.5 && b.right <= box.right + 0.5;
        return { name: el.textContent, whole, uncovered: at !== null && el.contains(at) };
      });
      if (!seen.whole || !seen.uncovered) cut.push(seen);
    }
    expect(cut).toEqual([]);
  });
