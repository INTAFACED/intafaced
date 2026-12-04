import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// At a 1440x900 computer with many layouts (issue 12911): each new layout's tab shows whole in the strip as it opens.
test('desk at 1440x900: each new layout opens with its tab whole in the strip', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  const seen = () =>
    layouts.evaluate((strip) => {
      const tab = strip.querySelector('[aria-current="true"]').parentElement.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      return {
        count: strip.querySelectorAll('.tab-main').length,
        more: strip.scrollWidth > strip.clientWidth,
        whole: tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5,
      };
    });
  const start = (await seen()).count;
  for (let n = 1; n <= 8; n += 1) {
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scratch').click();
    await expect.poll(seen, { timeout: 10_000 }).toMatchObject({ count: start + n, whole: true });
  }
  // The strip did run past its edge, so the check above saw a tab that had to be brought into view.
  expect((await seen()).more).toBe(true);
});
