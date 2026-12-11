import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13286: each layout has its own address. Switching by tab or by Alt+→ changes the address; Back returns to the
// layout before and Forward to the next without leaving the desk; a reload, or the address opened afresh, shows that
// layout; an address naming a layout the person doesn't have opens the usual one, with a short note.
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

  // By tab: the second layout, and its address.
  await tabOf(ids[1]).locator('.tab-main').click();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(layoutInAddress).toBe(ids[1]);
  const second = await shown.textContent();
  expect(second).not.toBe(first);

  // By key: Alt+→ to the third, and a different address again.
  await page.keyboard.press('Alt+ArrowRight');
  await expect(tabOf(ids[2]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(layoutInAddress).toBe(ids[2]);

  // Back: the second layout, then the first, still on the desk.
  await page.goBack();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  expect(layoutInAddress()).toBe(ids[1]);
  await page.goBack();
  await expect(tabOf(ids[0]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  expect(new URL(page.url()).pathname).toBe(desk);
  await expect(page.getByTestId('perps-frame')).toBeVisible();

  // Forward: the second again.
  await page.goForward();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  expect(layoutInAddress()).toBe(ids[1]);

  // A reload keeps it.
  const reopen = async (path) => {
    if (path) await page.goto(path);
    else await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  };
  await reopen();
  await expect(tabOf(ids[1]).locator('.tab-main')).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('perps-layout-lost')).toHaveCount(0);

  // A link to the third opens it.
  await reopen(`${desk}?layout=${encodeURIComponent(ids[2])}`);
  await expect(tabOf(ids[2]).locator('.tab-main')).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });

  // A layout the person doesn't have: the usual layout, and a note says so.
  await reopen(`${desk}?layout=someone-elses`);
  await expect(page.getByTestId('perps-layout-lost')).toHaveText(
    'The layout in this link isn’t one of yours, so the desk opened on your usual layout.',
  );
  await expect(tabOf(ids[2]).locator('.tab-main')).toHaveAttribute('aria-current', 'true');
  await expect.poll(layoutInAddress).toBe(ids[2]);
});
