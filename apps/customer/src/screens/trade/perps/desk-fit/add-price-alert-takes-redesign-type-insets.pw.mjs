import { boxOf, openDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921 (S12, part 3 of its measures): Add price alert's title is 13/700, 16 in from its edge, with the close
// glyph centred 24 from the end; its words start 16 in at 13px and its fields at 176, 208 wide; the note is 13px; the
// foot keeps 12 above and below its 32 keys, which are 13/700 and end 16 from the dialog's edge. Px at the redesign's
// 1710x985, the same at 1440.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: Add price alert takes the redesign's type and insets (S12)`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-alerts-bell').click();
    await page.getByTestId('perps-alerts-new').click();
    const modal = page.getByTestId('perps-alert-dialog');
    await expect(modal).toBeVisible();
    const dialog = await boxOf(modal);

    const title = modal.locator('.lo-alert-title');
    expect(await sized(title, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '700' });
    expect((await boxOf(title)).left - dialog.left).toBeCloseTo(16, 0);
    const close = await boxOf(modal.locator('.lo-alert-head .lo-close'));
    expect(dialog.right - (close.left + close.width / 2)).toBeCloseTo(24, 0);

    const field = modal.locator('.pda-form > .lt-field').first();
    const words = await boxOf(field.locator(':scope > span').first());
    expect(words.left - dialog.left).toBeCloseTo(16, 0);
    expect((await sized(field, 'font-size'))['font-size']).toBe('13px');
    expect((await sized(modal.locator('.pda-price'), 'font-size'))['font-size']).toBe('13px');
    const control = await boxOf(modal.locator('.pda-price [data-part="box"]'));
    expect(control.left - dialog.left).toBeCloseTo(176, 0);
    expect(control.left + control.width).toBeCloseTo(dialog.left + 400 - 16, 0);
    expect((await sized(modal.locator('.lo-alert-note'), 'font-size'))['font-size']).toBe('13px');

    const foot = await boxOf(modal.locator('.lo-alert-foot'));
    const save = page.getByTestId('perps-alert-save');
    const saveBox = await boxOf(save);
    expect(saveBox.top - foot.top).toBeCloseTo(13, 0); // the 1px rule, then 12
    expect(dialog.bottom - saveBox.bottom).toBeCloseTo(12, 0);
    expect(dialog.right - saveBox.right).toBeCloseTo(16, 0);
    for (const key of [save, modal.locator('.lo-alert-cancel')])
      expect(await sized(key, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '700' });
  });
}
