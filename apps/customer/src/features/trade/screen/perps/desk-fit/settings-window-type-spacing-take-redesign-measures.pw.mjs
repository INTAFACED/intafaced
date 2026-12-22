import { boxOf, cutIn, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the settings window's titles, ticks, radios and foot take the redesign's measures (S05-S07)`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskSettings(page));
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    const dialog = page.getByTestId('perps-settings');
    const display = page.getByTestId('perps-settings-display');
    await expect(display).toBeVisible();

    const main = (await sized(dialog.locator('.lt-sheet-title'), 'color')).color;
    const rule = (await boxOf(dialog.locator('.lt-sheet-head'))).bottom;
    const title = display.locator('.lo-section-title').first();
    expect(await sized(title, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '520' });
    expect((await boxOf(display.locator('.lo-switch-row').first())).top - rule).toBeCloseTo(16, 0);

    const ticks = display.locator('.lo-check-row');
    expect(await ticks.count()).toBeGreaterThan(1);
    const [first, second] = [await boxOf(ticks.nth(0)), await boxOf(ticks.nth(1))];
    expect(second.top - first.top).toBeCloseTo(26, 0);
    expect(await sized(ticks.first(), 'color', 'column-gap')).toEqual({ color: main, 'column-gap': '9px' });

    const foot = display.locator('.lo-reset-block');
    const footRule = await boxOf(foot.locator('.lo-divider'));
    const lastControl = await foot.evaluate((el) => el.previousElementSibling.getBoundingClientRect().bottom);
    expect(footRule.top - lastControl).toBeCloseTo(16, 0);
    const reset = page.getByTestId('perps-settings-display-reset');
    const resetBox = await boxOf(reset);
    expect(resetBox.top - footRule.bottom).toBeCloseTo(16, 0);
    expect(resetBox.height).toBeCloseTo(28, 0);
    expect((await sized(reset, 'font-weight'))['font-weight']).toBe('560');
    const pages = await boxOf(dialog.locator('.lo-settings-nav'));
    expect((await boxOf(dialog)).bottom - resetBox.bottom, 'the foot keeps 16 under its key').toBeGreaterThanOrEqual(14.5);
    expect((await boxOf(dialog)).bottom - pages.bottom, 'the window ends with its list of pages').toBeLessThanOrEqual(1.5);

    await page.getByTestId('perps-settings-tab-chart-display').click();
    const chart = page.getByTestId('perps-settings-chart-display');
    await expect(chart).toBeVisible();
    const radios = chart.locator('.lo-radio-row');
    expect((await sized(radios.first(), 'color'))['color']).toBe(main);
    expect((await boxOf(radios.nth(1))).top - (await boxOf(radios.nth(0))).top).toBeCloseTo(24, 0);
    const weights = await chart
      .locator('.lo-section-title:not(.lit-sr)')
      .evaluateAll((all) => all.map((one) => getComputedStyle(one).fontWeight));
    expect(weights.length).toBeGreaterThan(0);
    expect(new Set(weights)).toEqual(new Set(['520']));

    for (const tab of ['display', 'chart-display', 'chart-price', 'chart-data', 'chart-trading', 'orders', 'daily-loss']) {
      await page.getByTestId(`perps-settings-tab-${tab}`).click();
      await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
      expect(await cutIn(dialog), tab).toEqual([]);
      const hidden = await dialog.locator('.lo-settings-nav').evaluate((nav) => nav.scrollHeight - nav.clientHeight);
      expect(hidden, `${tab}: the list of pages is whole`).toBeLessThanOrEqual(0);
    }
  });
}
