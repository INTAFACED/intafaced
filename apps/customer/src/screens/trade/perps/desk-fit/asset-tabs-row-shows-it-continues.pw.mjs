// The redesign's scanner picture (S03, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// the asset panel's tab row holds five tabs where S03 has three, so in a narrow panel its last tab runs past the panel's
// edge ("Wh" at 1710, "Contra" at 1440). Each tab keeps its words whole and the row scrolls; while there is more
// past the row's end, a shade lies over that end, as the kit's tab rows draw it, so the cut tab reads as "more", not as
// broken. Scrolled to its end, the shade goes and the last tab is drawn whole.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the asset panel's tab row shades its far end while a tab runs past it`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const row = page.getByTestId('perps-asset').locator('.scan-tabs');
    await expect(row).toBeVisible();
    // What the row draws over its far end, and whether its last tab runs past it.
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
    // The case S03's reviewer saw: the last tab runs past the panel's edge. The row must say it continues.
    expect(await read()).toEqual({ lastCut: true, shade: true, shadeAtEnd: true });
    // Scrolled to its end: the last tab whole and nothing shaded over it.
    await row.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
    await expect.poll(read).toEqual({ lastCut: false, shade: false, shadeAtEnd: false });
  });
