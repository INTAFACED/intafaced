import { boxOf, cutIn, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921: the settings window's words and spacing measure as the redesign's settings pages (S05-S07; px at its
// 1710x985, the same at 1440): section titles bold, tick and radio words in the main text, ticks 26 apart with 9 to
// their words, the page 24 under the head's rule, and at the foot the rule 24 under the last control and a semibold Reset
// (30 tall, 600: the desk-parity reading of issue 14334).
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
    expect(await sized(title, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '700' });
    expect((await boxOf(title)).top - rule).toBeCloseTo(24, 0);

    // S05: the sounds ticks, 26 apart, 9 from box to words, the words in the main text.
    const ticks = display.locator('.lo-check-row');
    expect(await ticks.count()).toBeGreaterThan(1);
    const [first, second] = [await boxOf(ticks.nth(0)), await boxOf(ticks.nth(1))];
    expect(second.top - first.top).toBeCloseTo(26, 0);
    expect(await sized(ticks.first(), 'color', 'column-gap')).toEqual({ color: main, 'column-gap': '9px' });

    // The foot: the rule 24 under the last control, 24 to Reset (30 tall, 600), about 24 to the window's bottom.
    const foot = display.locator('.lo-reset-block');
    const footRule = await boxOf(foot.locator('.lo-divider'));
    const lastControl = await foot.evaluate((el) => el.previousElementSibling.getBoundingClientRect().bottom);
    expect(footRule.top - lastControl).toBeCloseTo(24, 0);
    const reset = page.getByTestId('perps-settings-display-reset');
    const resetBox = await boxOf(reset);
    expect(resetBox.top - footRule.bottom).toBeCloseTo(24, 0);
    expect(resetBox.height).toBeCloseTo(30, 0);
    expect((await sized(reset, 'font-weight'))['font-weight']).toBe('600');
    expect(Math.abs((await boxOf(dialog)).bottom - resetBox.bottom - 24)).toBeLessThanOrEqual(1.5);

    // S07a: the radios' words in the main text, 24 apart; every section title on the chart pages bold.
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
    expect(new Set(weights)).toEqual(new Set(['700']));

    for (const tab of ['display', 'chart-display', 'chart-price', 'chart-data', 'chart-trading', 'orders', 'daily-loss']) {
      await page.getByTestId(`perps-settings-tab-${tab}`).click();
      await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
      expect(await cutIn(dialog), tab).toEqual([]);
    }
  });
}
