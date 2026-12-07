import { boxOf, cutIn, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13015: the settings menu, the settings and shortcuts dialogs, the panel gallery, the new-layout chooser, the
// alerts and the chart's indicators and interval menus measure as the redesign's screens (S04-S12, C18, C21; px at the
// redesign's 1710x985, the same at 1440), and nothing in them is cut, on a computer or a phone.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the settings menu, settings and shortcuts are the redesign's (S04-S08), nothing cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskSettings(page));
    const key = page.getByTestId('perps-settings-key');
    await key.click();
    const menu = page.locator('.lt-menu').filter({ has: page.getByTestId('perps-menu-settings') });
    await expect(menu).toBeVisible();
    // S04: glass with no edge, 4 under its key with their end edges lined up; rows 32 (issue 14334); its switch 32 by 16.
    const [keyBox, menuBox] = [await boxOf(key), await boxOf(menu)];
    expect(menuBox.top - keyBox.bottom).toBeCloseTo(4, 0);
    expect(Math.abs(menuBox.right - keyBox.right)).toBeLessThanOrEqual(1);
    expect(await sized(menu, 'border-top-color', 'backdrop-filter', 'border-top-left-radius')).toMatchObject({
      'border-top-color': 'rgba(0, 0, 0, 0)',
      'border-top-left-radius': '8px',
    });
    expect((await sized(menu, 'backdrop-filter'))['backdrop-filter']).toContain('blur');
    expect((await boxOf(page.getByTestId('perps-menu-settings'))).height).toBeCloseTo(32, 0);
    const toggle = (await boxOf(menu.locator('.lt-menu-switch'))) ?? {};
    expect([Math.round(toggle.width), Math.round(toggle.height)]).toEqual([32, 16]);
    expect(await cutIn(menu)).toEqual([]);

    // S05: the dialog 154 from the top, glass, radius 8; its head 36, its title 13/700; its page list 144 wide, items 96
    // by 26 (issue 14334), its group heads at the list's edge; the theme list as wide as its column; Reset 30 tall.
    await page.getByTestId('perps-menu-settings').click();
    const dialog = page.getByTestId('perps-settings');
    await expect(page.getByTestId('perps-settings-display')).toBeVisible();
    const box = await boxOf(dialog);
    expect(box.top).toBeCloseTo(154, 0);
    expect(await sized(dialog, 'border-top-color', 'border-top-left-radius')).toEqual({
      'border-top-color': 'rgba(0, 0, 0, 0)',
      'border-top-left-radius': '8px',
    });
    expect((await boxOf(dialog.locator('.lt-sheet-head'))).height).toBeCloseTo(36, 0);
    expect(await sized(dialog.locator('.lt-sheet-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    const nav = dialog.locator('.lo-settings-nav');
    expect((await boxOf(nav)).width).toBeCloseTo(144, 0);
    const item = await boxOf(page.getByTestId('perps-settings-tab-display'));
    expect([Math.round(item.width), Math.round(item.height)]).toEqual([96, 26]);
    // Every page's name is on one line, inside its item ("Daily loss limit" is the longest).
    const spilt = await nav
      .locator('.lo-nav-btn')
      .evaluateAll((all) => all.filter((b) => b.scrollHeight > b.clientHeight).map((b) => b.textContent));
    expect(spilt).toEqual([]);
    expect((await boxOf(nav.locator('.lo-nav-head').first())).left).toBeCloseTo(item.left, 0);
    const content = await boxOf(dialog.locator('.lo-settings-content'));
    const theme = await boxOf(page.getByTestId('perps-settings-display').locator('.lo-select-wrap'));
    expect(content.right - 24 - theme.right).toBeCloseTo(0, 0);
    expect((await boxOf(page.getByTestId('perps-settings-display-reset'))).height).toBeCloseTo(30, 0);
    // The accessible colours switch right after its words, not at the far edge.
    const accessible = page.getByTestId('perps-settings-accessible');
    const words = await boxOf(accessible.locator('.lo-row-label'));
    expect((await boxOf(accessible.locator('.lo-switch-track'))).left - words.right).toBeCloseTo(12, 0);
    expect(await cutIn(dialog)).toEqual([]);

    // S07: a tick box 16 (issue 14334), a radio 16, the switch 32 by 16; each page whole.
    await page.getByTestId('perps-settings-tab-chart-display').click();
    await expect(page.getByTestId('perps-settings-chart-display')).toBeVisible();
    const tick = await boxOf(page.getByTestId('perps-settings-chart-candleBody'));
    expect([Math.round(tick.width), Math.round(tick.height)]).toEqual([16, 16]);
    const radio = await boxOf(page.getByTestId('perps-settings-chart-zoom-right'));
    expect([Math.round(radio.width), Math.round(radio.height)]).toEqual([16, 16]);
    const track = await boxOf(page.getByTestId('perps-settings-chart-gridLines').locator('.lo-switch-track'));
    expect([Math.round(track.width), Math.round(track.height)]).toEqual([32, 16]);
    for (const tab of ['chart-display', 'chart-price', 'chart-data', 'chart-trading', 'orders', 'daily-loss']) {
      await page.getByTestId(`perps-settings-tab-${tab}`).click();
      await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
      expect(await cutIn(dialog), tab).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // S08: 520 wide, its groups a rail down its start, rows 46, keys 28 tall at 13px with a 3px foot, at 180 from the words.
    await key.click();
    await page.getByTestId('perps-menu-shortcuts').click();
    const shortcuts = page.getByTestId('perps-shortcuts');
    await expect(shortcuts).toBeVisible();
    expect((await boxOf(shortcuts)).width).toBeCloseTo(520, 0);
    const rail = await boxOf(shortcuts.locator('[role="tablist"]'));
    const panel = await boxOf(shortcuts.locator('[role="tabpanel"]'));
    expect(rail.width).toBeCloseTo(120, 0);
    expect(rail.right).toBeLessThanOrEqual(panel.left + 0.5);
    const row = shortcuts.locator('.lo-kb-row').first();
    expect((await boxOf(row)).height).toBeCloseTo(46, 0);
    const kbd = row.locator('kbd').first();
    expect((await boxOf(kbd)).height).toBeCloseTo(28, 0);
    expect(await sized(kbd, 'font-size', 'border-bottom-width', 'background-color')).toEqual({
      'font-size': '13px',
      'border-bottom-width': '3px',
      'background-color': 'rgba(0, 0, 0, 0)',
    });
    expect((await boxOf(kbd)).left - (await boxOf(row.locator('dt'))).left).toBeCloseTo(180, 0);
    for (const tab of ['general', 'trading', 'chart']) {
      await page.getByTestId(`perps-shortcuts-tab-${tab}`).click();
      expect(await cutIn(shortcuts), tab).toEqual([]);
    }
  });
}
