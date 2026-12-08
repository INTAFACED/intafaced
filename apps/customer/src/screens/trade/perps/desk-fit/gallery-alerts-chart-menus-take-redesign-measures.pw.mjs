import { boxOf, cutIn, openDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 14336: the desk-parity judge (the reference's own pages) reads the gallery's cards with no padding across and square
// corners (a refused card keeps 2), the chooser's cards with none across and corners 4, Add new 16 tall (its press area
// still 24) with only its words changing under the pointer and while pressed, and the indicators' rows 40 tall at 14/400.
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
    // S09: 4 under Add panel, their start edges lined up; cards square with no padding across (a refused one radius 2),
    // their words still 16 in from the edge; titles 13/700.
    const add = page.getByTestId('perps-panel-add');
    await add.click();
    const gallery = page.getByTestId('perps-gallery');
    await expect(gallery).toBeVisible();
    const [addBox, galleryBox] = [await boxOf(add), await boxOf(gallery)];
    expect(galleryBox.top - addBox.bottom).toBeCloseTo(4, 0);
    expect(galleryBox.left).toBeCloseTo(addBox.left, 0);
    const card = gallery.locator('.lo-widget-card:enabled').first();
    expect(await sized(card, 'border-top-left-radius', 'padding-left', 'padding-right')).toEqual({
      'border-top-left-radius': '0px',
      'padding-left': '0px',
      'padding-right': '0px',
    });
    const refused = gallery.locator('.lo-widget-card:disabled').first();
    expect(await sized(refused, 'border-top-left-radius', 'padding-left', 'padding-right')).toEqual({
      'border-top-left-radius': '2px',
      'padding-left': '0px',
      'padding-right': '0px',
    });
    expect((await boxOf(card.locator('.lo-widget-title'))).left - (await boxOf(card)).left).toBeCloseTo(17, 0);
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
    const preset = presets.locator('.lo-preset-card').first();
    expect(await sized(preset, 'border-top-left-radius', 'padding-left', 'padding-right')).toEqual({
      'border-top-left-radius': '4px',
      'padding-left': '0px',
      'padding-right': '0px',
    });
    expect((await boxOf(preset.locator('.lo-preset-title'))).left - (await boxOf(preset)).left).toBeCloseTo(17, 0);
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
    // Add new: 16 tall; under the pointer and while pressed its words change colour and no layer goes over it.
    const addNew = page.getByTestId('perps-alerts-new');
    expect((await boxOf(addNew)).height).toBeCloseTo(16, 0);
    // Drawn 16 tall, it still takes a press anywhere in the 24px target the kit gives every button (WCAG 2.5.8).
    const newBox = await boxOf(addNew);
    for (const y of [newBox.top - 3.5, newBox.bottom + 3.5]) {
      expect(
        await page.evaluate(
          ([x, at]) => document.elementFromPoint(x, at)?.closest('[data-testid="perps-alerts-new"]') != null,
          [newBox.left + newBox.width / 2, y],
        ),
      ).toBe(true);
    }
    const resting = await sized(addNew, 'color', 'background-image');
    await addNew.hover();
    const over = await sized(addNew, 'color', 'background-image');
    expect(over['background-image']).toBe('none');
    expect(over.color).not.toBe(resting.color);
    await page.mouse.down();
    const held = await sized(addNew, 'color', 'background-image');
    await page.mouse.up();
    expect(held['background-image']).toBe('none');
    expect(held.color).not.toBe(resting.color);
    await expect(page.getByTestId('perps-alert-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('perps-alert-dialog')).toHaveCount(0);
    await addNew.click();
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

    // C18: the indicators 352 by 400, a 47 head, its title 13/700, its rows 40 tall at 14/400.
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
    for (const row of [studies.locator('.lo-fly-row').first(), studies.locator('[data-action="add-indicator"]')]) {
      expect(await sized(row, 'font-size', 'font-weight')).toEqual({ 'font-size': '14px', 'font-weight': '400' });
      expect((await boxOf(row)).height).toBeCloseTo(40, 0);
    }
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
