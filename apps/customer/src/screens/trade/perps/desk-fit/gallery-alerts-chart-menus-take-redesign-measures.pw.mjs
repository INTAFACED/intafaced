import { boxOf, cutIn, openDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13015: the settings menu, the settings and shortcuts dialogs, the panel gallery, the new-layout chooser, the
// alerts and the chart's indicators and interval menus measure as the redesign's screens (S04-S12, C18, C21; px at the
// redesign's 1710x985, the same at 1440), and nothing in them is cut, on a computer or a phone.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the gallery, the layouts, the alerts and the chart's menus are the redesign's (S09-S12, C18, C21), nothing cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    // S09: 4 under Add panel, their start edges lined up; cards radius 2, padding 16, titles 13/700.
    const add = page.getByTestId('perps-panel-add');
    await add.click();
    const gallery = page.getByTestId('perps-gallery');
    await expect(gallery).toBeVisible();
    const [addBox, galleryBox] = [await boxOf(add), await boxOf(gallery)];
    expect(galleryBox.top - addBox.bottom).toBeCloseTo(4, 0);
    expect(galleryBox.left).toBeCloseTo(addBox.left, 0);
    const card = gallery.locator('.lo-widget-card').first();
    expect(await sized(card, 'border-top-left-radius', 'padding-top', 'padding-left')).toEqual({
      'border-top-left-radius': '2px',
      'padding-top': '16px',
      'padding-left': '16px',
    });
    expect(await sized(card.locator('.lo-widget-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    expect(await cutIn(gallery)).toEqual([]);
    await add.click();
    await expect(gallery).toHaveCount(0);

    // S10: the new-layout chooser 332 wide, 4 under its key.
    const plus = page.getByTestId('perps-layout-add');
    await plus.click();
    const presets = page.getByTestId('perps-presets');
    await expect(presets).toBeVisible();
    const presetsBox = await boxOf(presets);
    expect(presetsBox.width).toBeCloseTo(332, 0);
    expect(presetsBox.top - (await boxOf(plus)).bottom).toBeCloseTo(4, 0);
    expect(await sized(presets.locator('.lo-preset-card').first(), 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '2px' });
    expect(await cutIn(presets)).toEqual([]);
    await plus.click();

    // S11, S12: the alerts 336 by 521 with a 40 head, glass with no edge; Add price alert 4 beside them, its head 40,
    // its fields 32 tall and 12 apart, a rule above its keys, which are 32 tall.
    await page.getByTestId('perps-alerts-bell').click();
    const alerts = page.locator('.lo-alerts');
    await expect(alerts).toBeVisible();
    const alertsBox = await boxOf(alerts);
    expect([Math.round(alertsBox.width), Math.round(alertsBox.height)]).toEqual([336, 521]);
    expect((await boxOf(alerts.locator('.lo-alerts-head'))).height).toBeCloseTo(40, 0);
    expect(await sized(alerts.locator('.lo-alerts-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    expect((await sized(alerts, 'border-top-color'))['border-top-color']).toBe('rgba(0, 0, 0, 0)');
    await page.getByTestId('perps-alerts-new').click();
    const modal = page.getByTestId('perps-alert-dialog');
    await expect(modal).toBeVisible();
    const modalBox = await boxOf(modal);
    expect(alertsBox.left - modalBox.right).toBeCloseTo(4, 0);
    expect((await boxOf(modal.locator('.lo-alert-head'))).height).toBeCloseTo(40, 0);
    const fields = await modal
      .locator('.pda-form > .lt-field')
      .evaluateAll((all) => all.map((f) => JSON.parse(JSON.stringify(f.getBoundingClientRect()))));
    for (const [one, next] of fields.slice(0, -1).map((f, i) => [f, fields[i + 1]])) expect(next.top - one.bottom).toBeCloseTo(12, 0);
    const box = await boxOf(modal.locator('.pda-price [data-part="box"]'));
    expect(box.height).toBeCloseTo(32, 0);
    expect((await sized(modal.locator('.lo-alert-foot'), 'border-top-width'))['border-top-width']).toBe('1px');
    expect((await boxOf(page.getByTestId('perps-alert-save'))).height).toBeCloseTo(32, 0);
    expect(await cutIn(modal)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await page.getByTestId('perps-alerts-bell').click();
    await expect(alerts).toHaveCount(0);

    // C18: the indicators 352 by 400, a 47 head, its title 13/700, its rows at 13/400.
    const chart = page.getByTestId('perps-chart').first();
    await chart.getByTestId('perps-chart-studies').click();
    const studies = page.getByTestId('perps-fly-studies');
    await expect(studies).toBeVisible();
    const studiesBox = await boxOf(studies);
    expect([Math.round(studiesBox.width), Math.round(studiesBox.height)]).toEqual([352, 400]);
    expect((await boxOf(studies.locator('.lo-fly-head'))).height).toBeCloseTo(47, 0);
    expect(await sized(studies.locator('.lo-fly-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '700',
    });
    expect(await sized(studies.locator('.lo-fly-row').first(), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '400',
    });
    expect(await cutIn(studies)).toEqual([]);
    await page.keyboard.press('Escape');

    // C21: the interval menu 230 wide, glass with no edge, radius 8, its items 32 apart at 13px.
    await chart.getByTestId('perps-chart-interval').click();
    const intervals = page.locator('.cc-interval-menu');
    await expect(intervals).toBeVisible();
    expect((await boxOf(intervals)).width).toBeCloseTo(230, 0);
    expect(await sized(intervals, 'border-top-color', 'border-top-left-radius')).toEqual({
      'border-top-color': 'rgba(0, 0, 0, 0)',
      'border-top-left-radius': '8px',
    });
    const option = intervals.locator('.cc-interval-option').first();
    expect((await boxOf(option)).height).toBeCloseTo(32, 0);
    expect((await sized(option, 'font-size'))['font-size']).toBe('13px');
    expect(await cutIn(intervals)).toEqual([]);
  });
}
