import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The ticket's Order type list at a 1440x900 computer: opened, every option shows whole on one line inside the window,
// a refused type's words included, none scrolled out of the list (a proof read saw them wrapped one word
// a line in a strip as narrow as the key).
test('desk at 1440x900: the order ticket’s Order type list shows every option whole, each on one line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const types = page.getByTestId('perps-ticket').getByTestId('venue-order-types');
  await types.getByRole('combobox', { name: 'Order type', exact: true }).click();
  const list = types.getByRole('listbox');
  await expect(list).toBeVisible();
  const seen = await list.evaluate((box) => {
    const at = box.getBoundingClientRect();
    return {
      scrolls: box.scrollHeight > box.clientHeight + 0.5,
      options: [...box.querySelectorAll('[role="option"]')].map((o) => {
        const b = o.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(o).lineHeight) || parseFloat(getComputedStyle(o).fontSize) * 1.5;
        const range = document.createRange();
        range.selectNodeContents(o);
        return {
          text: o.textContent,
          lines: range.getClientRects().length,
          inList: b.top >= at.top - 0.5 && b.bottom <= at.bottom + 0.5 && b.left >= at.left - 0.5 && b.right <= at.right + 0.5,
          inWindow: b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth,
          tall: b.height < line * 2.5,
        };
      }),
    };
  });
  expect(seen.options.length, 'the list has its options').toBeGreaterThanOrEqual(2);
  expect(seen.scrolls, 'the list scrolls inside itself').toBe(false);
  for (const o of seen.options) expect(o, o.text ?? '').toMatchObject({ lines: 1, inList: true, inWindow: true, tall: true });
});
