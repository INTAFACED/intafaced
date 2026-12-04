import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// On a 390x844 phone (issue 12911): the shown layout's tab lies whole inside the layout strip: after a switch to the
// last layout, and when the desk opens again on it, with nothing scrolled by hand.
test('desk at 390x844: the shown layout’s tab is whole in the strip after a switch and when the desk opens on it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.locator('[aria-current="true"]')).toHaveCount(1);
  const shown = () =>
    layouts.evaluate((strip) => {
      const tab = strip.querySelector('[aria-current="true"]').parentElement.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      return {
        name: strip.querySelector('[aria-current="true"]').textContent,
        whole: tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5,
      };
    });
  const tabs = await layouts.locator('.tab-main').allTextContents();
  const last = tabs.at(-1);
  expect(tabs.length).toBeGreaterThan(2);
  // The last layout, by its key (Alt and its number), so nothing scrolls the strip but the desk.
  await page.mouse.click(5, 400);
  await page.keyboard.press(`Alt+Digit${tabs.length}`);
  await expect.poll(shown, { timeout: 10_000 }).toEqual({ name: last, whole: true });
  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect.poll(shown, { timeout: 10_000 }).toEqual({ name: last, whole: true });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/shown-tab-390.png` });
});
