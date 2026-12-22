import { boxOf, cutIn, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const rimOf = (page) =>
  page.locator('.pd[data-summit-surface]').evaluate((desk) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ds-summit-rim)';
    desk.append(probe);
    const rim = getComputedStyle(probe).color;
    probe.remove();
    return rim;
  });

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

    await page.getByTestId('perps-menu-settings').click();
    const dialog = page.getByTestId('perps-settings');
    await expect(page.getByTestId('perps-settings-display')).toBeVisible();
    const box = await boxOf(dialog);
    expect(box.top).toBeCloseTo(154, 0);
    expect(await sized(dialog, 'border-top-color', 'border-top-left-radius')).toEqual({
      'border-top-color': await rimOf(page),
      'border-top-left-radius': '8px',
    });
    expect((await boxOf(dialog.locator('.lt-sheet-head'))).height).toBeCloseTo(36, 0);
    expect(await sized(dialog.locator('.lt-sheet-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '580',
    });
    const nav = dialog.locator('.lo-settings-nav');
    expect((await boxOf(nav)).width).toBeCloseTo(136, 0);
    const item = await boxOf(page.getByTestId('perps-settings-tab-display'));
    expect([Math.round(item.width), Math.round(item.height)]).toEqual([128, 26]);
    const spilt = await nav
      .locator('.lo-nav-btn')
      .evaluateAll((all) => all.filter((b) => b.scrollHeight > b.clientHeight).map((b) => b.textContent));
    expect(spilt).toEqual([]);
    expect((await boxOf(nav.locator('.lo-nav-head').first())).left, 'a heading starts over its pages’ words').toBeCloseTo(item.left + 8, 0);
    const content = await boxOf(dialog.locator('.lo-settings-content'));
    expect((await boxOf(page.getByTestId('perps-settings-display-reset'))).height).toBeCloseTo(28, 0);
    const accessible = page.getByTestId('perps-settings-accessible');
    const words = await boxOf(accessible.locator('.lo-row-label'));
    const accessibleTrack = await boxOf(accessible.locator('.lo-switch-track'));
    expect(accessibleTrack.left - words.right).toBeCloseTo(12, 0);
    expect(content.right - 16 - accessibleTrack.right).toBeCloseTo(0, 0);
    expect(await cutIn(dialog)).toEqual([]);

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

    await key.click();
    await page.getByTestId('perps-menu-shortcuts').click();
    const shortcuts = page.getByTestId('perps-shortcuts');
    await expect(shortcuts).toBeVisible();
    expect((await boxOf(shortcuts)).width).toBeCloseTo(524, 0);
    const rail = await boxOf(shortcuts.locator('[role="tablist"]'));
    const panel = await boxOf(shortcuts.locator('[role="tabpanel"]'));
    expect(rail.width).toBeCloseTo(136, 0);
    expect(rail.right).toBeLessThanOrEqual(panel.left + 0.5);
    const chosen = await boxOf(shortcuts.locator('[role="tab"][aria-selected="true"]'));
    const row = shortcuts.locator('.lo-kb-row').first();
    expect((await boxOf(row)).left - chosen.right, 'the chosen group stands clear of its keys').toBeGreaterThanOrEqual(8);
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
