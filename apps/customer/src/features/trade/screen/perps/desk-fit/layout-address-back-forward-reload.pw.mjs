import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: each layout has its own address, which Back, Forward, a reload and a link follow', async ({ page }) => {
  await openDesk(page, 1440, 900);
  const desk = new URL(page.url()).pathname;
  const strip = page.getByRole('navigation', { name: 'Layouts' });
  const shown = strip.locator('[aria-current="true"]');
  const layoutInAddress = () => new URL(page.url()).searchParams.get('layout');
  const ids = await strip
    .locator('[data-testid^="perps-layout-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid').slice('perps-layout-'.length)));
  expect(ids.length).toBeGreaterThanOrEqual(3);
  const tabOf = (id) => page.getByTestId(`perps-layout-${id}`);
  await expect(tabOf(ids[0]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  const first = await shown.textContent();

  await tabOf(ids[1]).locator('.tab-main').click();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(layoutInAddress).toBe(ids[1]);
  const second = await shown.textContent();
  expect(second).not.toBe(first);

  await page.keyboard.press('Alt+ArrowRight');
  await expect(tabOf(ids[2]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(layoutInAddress).toBe(ids[2]);

  await page.goBack();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  expect(layoutInAddress()).toBe(ids[1]);
  await page.goBack();
  await expect(tabOf(ids[0]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  expect(new URL(page.url()).pathname).toBe(desk);
  await expect(page.getByTestId('perps-frame')).toBeVisible();

  await page.goForward();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  expect(layoutInAddress()).toBe(ids[1]);

  const reopen = async (path) => {
    if (path) await page.goto(path);
    else await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  };
  await reopen();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('perps-layout-lost')).toHaveCount(0);

  await reopen(`${desk}?layout=${encodeURIComponent(ids[2])}`);
  await expect(tabOf(ids[2]).locator('.tab-main')).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });

  await reopen(`${desk}?layout=someone-elses`);
  await expect(page.getByTestId('perps-layout-lost')).toHaveText(
    'The layout in this link isn’t one of yours, so the desk opened on your usual layout.',
  );
  await expect(tabOf(ids[2]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(layoutInAddress).toBe(ids[2]);
});
