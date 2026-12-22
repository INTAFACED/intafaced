import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height, cut } of [
  { width: 1710, height: 985, cut: false },
  { width: 1440, height: 900, cut: false },
  { width: 1060, height: 800, cut: true },
])
  test(`desk at ${width}x${height}: no tab of the asset panel is cut; the ones without room open from More, and only then`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const row = page.getByTestId('perps-asset').locator('.scan-tabs');
    await expect(row).toBeVisible();
    const cutTabs = () =>
      row.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return [...el.querySelectorAll('.scan-tab')]
          .filter((tab) => getComputedStyle(tab).visibility !== 'hidden' && tab.getBoundingClientRect().right > box.right + 0.5)
          .map((tab) => tab.textContent);
      });
    await expect.poll(cutTabs).toEqual([]);
    const more = page.getByTestId('perps-asset-more');
    if (!cut) return expect(more).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Who’s trading', exact: true })).toHaveCount(0);
    await more.click();
    await page.getByRole('menuitemradio', { name: 'Who’s trading', exact: true }).click();
    await expect(more, 'the open one is named').toHaveText('Who’s trading');
    await expect(page.getByTestId('perps-asset').getByRole('group', { name: 'Window' })).toBeVisible();
    await expect.poll(cutTabs).toEqual([]);
  });
