import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: every trigger in Add price alert shows whole in its select`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-alerts-bell').click();
    await page.getByTestId('perps-alerts-new').click();
    const modal = page.getByTestId('perps-alert-dialog');
    await expect(modal).toBeVisible();
    const select = modal.getByRole('combobox', { name: 'Trigger', exact: true });
    await expect(select).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const fits = await select.evaluate((el) => {
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = style.font;
      return [...el.options].map((option) => ({
        trigger: option.text,
        words: Math.ceil(pen.measureText(option.text).width),
        room: Math.floor(room),
      }));
    });
    expect(fits.length, 'the triggers offered').toBe(5);
    expect(
      fits.filter((one) => one.words > one.room),
      'triggers wider than the room their select keeps for words',
    ).toEqual([]);
  });
}
