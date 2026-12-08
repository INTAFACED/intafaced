import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13360: the layout tabs use the top bar's free room before any is hidden, and when some are hidden a mouse wheel
// turned over the tabs brings them into view.

const openDesk = async (page, width, height) => {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
};

const addLayouts = async (page, count) => {
  for (let n = 0; n < count; n += 1) {
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scratch').click();
    await page.keyboard.press('Escape');
  }
};

/** Every tab, whole or cut, and how the strip sits against the venue's name beside it. */
const strip = (page) =>
  page.getByRole('navigation', { name: 'Layouts' }).evaluate((nav) => {
    const box = nav.getBoundingClientRect();
    const tabs = [...nav.querySelectorAll('.tab-pill')].map((tab) => tab.getBoundingClientRect());
    const name = document.querySelector('[data-testid="perps-market-status"]').getBoundingClientRect();
    const keys = document.querySelector('.topbar-right').getBoundingClientRect();
    return {
      count: tabs.length,
      whole: tabs.filter((tab) => tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5).length,
      runsPast: nav.scrollWidth > nav.clientWidth + 1,
      scrolled: Math.abs(nav.scrollLeft),
      apart: name.left >= box.right && keys.left >= name.right,
    };
  });

test('desk at 1440x900: the six ready-made layouts all show whole', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await expect.poll(() => strip(page)).toMatchObject({ count: 6, whole: 6, runsPast: false, apart: true });
});

test('desk at 1920x1080 with eight layouts: every tab shows whole, using the bar room the venue name leaves', async ({ page }) => {
  await openDesk(page, 1920, 1080);
  await addLayouts(page, 2);
  await expect.poll(() => strip(page)).toMatchObject({ count: 8, whole: 8, runsPast: false, apart: true });
});

test('desk at 1440x900 with more layouts than the bar holds: the mouse wheel over the tabs brings the hidden ones into view', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  await addLayouts(page, 6);
  await expect.poll(() => strip(page)).toMatchObject({ count: 12, runsPast: true, apart: true });
  // The newest layout is shown, so the strip rests at its end; bring it back to its start first.
  await page.getByRole('navigation', { name: 'Layouts' }).evaluate((nav) => nav.scrollTo({ left: 0 }));
  await expect.poll(() => strip(page)).toMatchObject({ scrolled: 0 });
  const first = await strip(page);
  expect(first.whole).toBeLessThan(12);
  await page.getByRole('navigation', { name: 'Layouts' }).hover();
  await page.mouse.wheel(0, 2000);
  const after = await strip(page);
  expect(after.scrolled).toBeGreaterThan(0);
  // At the strip's end, the last tab is whole.
  const lastWhole = await page.getByRole('navigation', { name: 'Layouts' }).evaluate((nav) => {
    const box = nav.getBoundingClientRect();
    const last = [...nav.querySelectorAll('.tab-pill')].at(-1).getBoundingClientRect();
    return last.left >= box.left - 0.5 && last.right <= box.right + 0.5;
  });
  expect(lastWhole).toBe(true);
});
