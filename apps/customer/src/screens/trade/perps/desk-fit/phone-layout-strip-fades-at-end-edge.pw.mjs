import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// A 390 px phone: the layout strip runs past the window's edge, and it shows that it does. Until it is scrolled to its
// end a shade covers its end edge, + beside it stays whole in the window, and scrolled to its end the shade lifts and
// the last tab's menu key shows whole.
test('desk at 390x844: the layout strip fades at its end edge until scrolled there, with + always whole', async ({ page }) => {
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
  await expect(layouts.getByRole('button', { name: 'Two charts', exact: true })).toBeAttached();
  // Measured until the bar settles (its chips fill in as the demo world answers).
  const measure = () =>
    layouts.evaluate((strip) => {
      const whole = (key) => {
        const b = key.getBoundingClientRect();
        return b.left >= -0.5 && b.right <= innerWidth + 0.5;
      };
      const keys = [...strip.querySelectorAll('button')];
      return {
        more: strip.scrollWidth - strip.clientWidth > 0,
        faded: getComputedStyle(strip, '::after').content !== 'none',
        add: whole(document.querySelector('[data-testid="perps-layout-add"]')),
        last: whole(keys.at(-1)),
      };
    });
  // As the desk opens: more tabs than fit, the end edge faded, + whole.
  await expect.poll(measure, { timeout: 10_000 }).toMatchObject({ more: true, faded: true, add: true });
  // Scrolled to its end: the fade lifts and the last tab's menu key shows whole.
  await layouts.evaluate((strip) => strip.scrollTo({ left: strip.scrollWidth }));
  await expect.poll(measure, { timeout: 10_000 }).toEqual({ more: true, faded: false, add: true, last: true });
});
