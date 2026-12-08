import { boxOf, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13829 (`Settings`, desk settings › Orders): the redesign's settings flyover is moved by its head. Its title is a
// draggable button, the head 36 tall and padded 16 round and 8 at the end (S05, S06); the handle is drawn 4 tall inside the
// head, as the reference's, its words standing out of it, and takes the pointer over the head's whole height, never less
// than the kit's least target of 24 (decision on issue 13829, 7 Dec). Dragged by the pointer the flyover follows it and stays whole on the
// screen; with the handle focused an arrow key moves it 16; it opens where it always does. On a phone the head and its
// handle are a finger's 44 tall.
for (const [width, height, phone] of [
  [1710, 985, false],
  [390, 844, true],
]) {
  test(`desk at ${width}x${height}: the settings flyover's head is a handle that moves it, as the redesign's (S05, S06)`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskSettings(page));
    const open = async () => {
      if (!(await page.getByTestId('perps-settings-key').isVisible())) await page.getByTestId('perps-bar-more').click();
      await page.getByTestId('perps-settings-key').click();
      await page.getByTestId('perps-menu-settings').click();
      await page.getByTestId('perps-settings-tab-orders').click();
      await expect(page.getByTestId('perps-settings-orders')).toBeVisible();
    };
    await open();
    const dialog = page.getByTestId('perps-settings');
    const handle = dialog.getByRole('button', { name: 'Settings', exact: true });
    await expect(handle).toHaveAttribute('aria-roledescription', 'draggable');
    await expect(handle).toHaveAccessibleDescription(/arrow key/);
    const [head, grip0] = [await boxOf(dialog.locator('.lt-sheet-head')), await boxOf(handle)];
    expect(grip0.top).toBeGreaterThanOrEqual(head.top);
    expect(grip0.bottom).toBeLessThanOrEqual(head.bottom);
    expect(await sized(dialog.locator('.lt-sheet-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    if (phone) {
      expect(Math.round(head.height)).toBe(44);
      expect(Math.round(grip0.height)).toBe(44);
    } else {
      expect(head.height).toBeCloseTo(36, 0);
      expect(await sized(dialog.locator('.lt-sheet-head'), 'padding-top', 'padding-left', 'padding-right')).toEqual({
        'padding-top': '16px',
        'padding-left': '16px',
        'padding-right': '8px',
      });
      expect(Math.round(grip0.height)).toBe(4);
    }
    // Where the pointer takes hold: the handle answers at the head's top and foot, a target at least 24 tall (44 on a phone).
    const reach = await handle.evaluate((el) => {
      const head = el.parentElement.getBoundingClientRect();
      const x = el.getBoundingClientRect().left + 10;
      const hits = [];
      for (let y = Math.ceil(head.top); y < head.bottom; y++) if (el.contains(document.elementFromPoint(x, y))) hits.push(y);
      return hits.length ? hits[hits.length - 1] - hits[0] + 1 : 0;
    });
    expect(reach).toBeGreaterThanOrEqual(phone ? 44 : 24);
    expect(reach).toBeGreaterThanOrEqual(Math.floor(head.height) - 1);

    const start = await boxOf(dialog);
    if (!phone) expect(start.top).toBeCloseTo(154, 0);
    // The title's words, where a person takes hold of it.
    const grip = await boxOf(dialog.locator('.lt-sheet-title'));
    const [x, y] = [grip.left + 10, grip.top + grip.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 40, y + 60, { steps: 4 });
    await page.mouse.up();
    const dragged = await boxOf(dialog);
    // A phone's flyover has little room at its side and below: it goes as far as it stays whole.
    expect(dragged.left).toBeCloseTo(start.left - Math.min(40, start.left), 0);
    expect(dragged.top).toBeCloseTo(start.top + Math.min(60, height - start.bottom), 0);
    expect(dragged.left < start.left || dragged.top > start.top).toBe(true);
    await expect(page.getByTestId('perps-settings-orders')).toBeVisible();

    // The arrow keys move it a step; a drag far past the window leaves it whole on the screen.
    await handle.focus();
    await page.keyboard.press('ArrowUp');
    expect((await boxOf(dialog)).top).toBeCloseTo(dragged.top - 16, 0);
    const now = await boxOf(handle);
    await page.mouse.move(now.left + 10, now.top + 2);
    await page.mouse.down();
    await page.mouse.move(now.left + 10 + width * 2, now.top + 2 + height * 2, { steps: 4 });
    await page.mouse.up();
    const pushed = await boxOf(dialog);
    expect(pushed.right).toBeLessThanOrEqual(width + 0.5);
    expect(pushed.bottom).toBeLessThanOrEqual(height + 0.5);
    expect(pushed.left).toBeGreaterThanOrEqual(-0.5);
    expect(pushed.top).toBeGreaterThanOrEqual(-0.5);

    // Closed and opened again, it is back where it opens.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await open();
    const again = await boxOf(page.getByTestId('perps-settings'));
    expect([Math.round(again.left), Math.round(again.top)]).toEqual([Math.round(start.left), Math.round(start.top)]);
  });
}
