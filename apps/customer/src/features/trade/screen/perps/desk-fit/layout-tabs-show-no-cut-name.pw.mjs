import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const openAt = async (page, width, height, address) => {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto(address);
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
};

const cutShown = (page) =>
  page.getByRole('navigation', { name: 'Layouts' }).evaluate((strip) => {
    const box = strip.getBoundingClientRect();
    const cut = [...strip.querySelectorAll('.tab-pill')].flatMap((tab) => {
      const at = tab.getBoundingClientRect();
      const shows = getComputedStyle(tab).opacity !== '0' && getComputedStyle(tab).visibility !== 'hidden';
      return shows && (at.left < box.left - 0.5 || at.right > box.right + 0.5) ? [tab.textContent] : [];
    });
    return { cut, past: strip.scrollWidth - strip.clientWidth };
  });

test('desk at 390x844: no layout tab shows cut by the strip’s edge, wherever the strip is scrolled', async ({ page }) => {
  await openAt(page, 390, 844, '/trade/futures');
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.getByRole('button', { name: 'Two charts', exact: true })).toBeAttached();
  await expect.poll(async () => (await cutShown(page)).cut, { timeout: 10_000 }).toEqual([]);
  const { past } = await cutShown(page);
  expect(past).toBeGreaterThan(0);
  for (let left = 0; left <= past + 24; left += 24) {
    await layouts.evaluate((strip, to) => strip.scrollTo({ left: to }), left);
    await expect.poll(async () => (await cutShown(page)).cut, { timeout: 5_000 }).toEqual([]);
  }
});

test('desk at 1440x900 on /trade/orders: the Orders layout joins the strip and no other tab shows cut', async ({ page }) => {
  await openAt(page, 1440, 900, '/trade/orders');
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('Orders', { timeout: 10_000 });
  await expect.poll(async () => (await cutShown(page)).cut, { timeout: 10_000 }).toEqual([]);
});
