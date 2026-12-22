import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height, cut } of [
  { width: 1710, height: 985, cut: false },
  { width: 1440, height: 900, cut: false },
  { width: 1060, height: 800, cut: true },
])
  test(`desk at ${width}x${height}: the asset panel's tab row shades its far end while a tab runs past it, and only then`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const row = page.getByTestId('perps-asset').locator('.scan-tabs');
    await expect(row).toBeVisible();
    const read = () =>
      row.evaluate((el) => {
        const end = getComputedStyle(el, '::after');
        const box = el.getBoundingClientRect();
        const last = el.querySelector('.scan-tab:last-of-type').getBoundingClientRect();
        return {
          lastCut: last.right > box.right + 0.5,
          shade: end.content !== 'none' && end.backgroundImage.includes('gradient'),
          shadeAtEnd: end.content !== 'none' && end.position === 'sticky' && end.insetInlineEnd === '0px',
        };
      });
    expect(await read()).toEqual({ lastCut: cut, shade: cut, shadeAtEnd: cut });
    await row.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
    await expect.poll(read).toEqual({ lastCut: false, shade: false, shadeAtEnd: false });
  });
