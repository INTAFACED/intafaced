import { boxOf, cutIn, openTradeDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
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
  test(`desk at ${width}x${height}: the gallery, the layouts, the alerts and the chart's menus are the redesign's (S09-S12, C18, C21), nothing cut`, async ({
    page,
  }) => {
    await openTradeDesk(page, width, height);
    const rim = await rimOf(page);
    const add = page.getByTestId('perps-panel-add');
    await add.click();
    const gallery = page.getByTestId('perps-gallery');
    await expect(gallery).toBeVisible();
    const [addBox, galleryBox] = [await boxOf(add), await boxOf(gallery)];
    expect(galleryBox.top - addBox.bottom).toBeCloseTo(4, 0);
    expect(galleryBox.left).toBeCloseTo(addBox.left, 0);
    const card = gallery.locator('.lo-widget-card:not([aria-disabled])').first();
    expect(await sized(card, 'border-top-left-radius', 'padding-left', 'padding-right')).toEqual({
      'border-top-left-radius': '4px',
      'padding-left': '0px',
      'padding-right': '0px',
    });
    const refused = gallery.locator('.lo-widget-card[aria-disabled="true"]').first();
    expect(await sized(refused, 'border-top-left-radius', 'padding-left', 'padding-right')).toEqual({
      'border-top-left-radius': '4px',
      'padding-left': '0px',
      'padding-right': '0px',
    });
    expect((await boxOf(card.locator('.lo-widget-title'))).left - (await boxOf(card)).left).toBeCloseTo(12, 0);
    expect(await sized(card.locator('.lo-widget-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '560',
    });
    expect(await cutIn(gallery)).toEqual([]);
    await add.click();
    await expect(gallery).toHaveCount(0);

    const plus = page.getByTestId('perps-layout-add');
    await plus.click();
    const presets = page.getByTestId('perps-presets');
    await expect(presets).toBeVisible();
    const presetsBox = await boxOf(presets);
    expect(presetsBox.width).toBeCloseTo(698, 0);
    expect(presetsBox.top - (await boxOf(plus)).bottom).toBeCloseTo(4, 0);
    const preset = presets.locator('.lo-preset-card').first();
    expect(await sized(preset, 'border-top-left-radius', 'padding-left', 'padding-right')).toEqual({
      'border-top-left-radius': '4px',
      'padding-left': '0px',
      'padding-right': '0px',
    });
    expect((await boxOf(preset.locator('.lo-preset-title'))).left - (await boxOf(preset)).left).toBeCloseTo(12, 0);
    expect(await cutIn(presets)).toEqual([]);
    await plus.click();

    await page.getByTestId('perps-alerts-bell').click();
    const alerts = page.locator('.lo-alerts');
    await expect(alerts).toBeVisible();
    const alertsBox = await boxOf(alerts);
    expect([Math.round(alertsBox.width), Math.round(alertsBox.height)]).toEqual([340, 521]);
    expect((await boxOf(alerts.locator('.lo-alerts-head'))).height).toBeCloseTo(36, 0);
    expect(await sized(alerts.locator('.lo-alerts-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '580',
    });
    expect((await sized(alerts, 'border-top-color'))['border-top-color']).toBe(rim);
    const addNew = page.getByTestId('perps-alerts-new');
    expect((await boxOf(addNew)).height).toBeCloseTo(16, 0);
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
    expect((await boxOf(modal.locator('.lo-alert-head'))).height).toBeCloseTo(36, 0);
    const fields = await modal
      .locator('.pda-form > :is(.lt-field, .pda-price)')
      .evaluateAll((all) => all.map((f) => JSON.parse(JSON.stringify(f.getBoundingClientRect()))));
    for (const [one, next] of fields.slice(0, -1).map((f, i) => [f, fields[i + 1]])) expect(next.top - one.bottom).toBeCloseTo(6, 0);
    const box = await boxOf(modal.locator('.pda-price [data-part="box"]'));
    expect(box.height).toBeCloseTo(30, 0);
    expect((await sized(modal.locator('.lo-alert-foot'), 'border-top-width'))['border-top-width']).toBe('1px');
    expect((await boxOf(page.getByTestId('perps-alert-save'))).height).toBeCloseTo(32, 0);
    expect(await cutIn(modal)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await page.getByTestId('perps-alerts-bell').click();
    await expect(alerts).toHaveCount(0);

    const chart = page.getByTestId('perps-chart').first();
    await chart.getByTestId('perps-chart-studies').click();
    const studies = page.getByTestId('perps-fly-studies');
    await expect(studies).toBeVisible();
    const studiesBox = await boxOf(studies);
    const filled = await studies.evaluate(
      (menu) =>
        [...menu.children].reduce((sum, part) => sum + part.getBoundingClientRect().height, 0) + menu.offsetHeight - menu.clientHeight,
    );
    expect([Math.round(studiesBox.width), Math.round(studiesBox.height)]).toEqual([352, 147]);
    expect(Math.round(studiesBox.height)).toBe(Math.round(filled));
    expect((await boxOf(studies.locator('.lo-fly-head'))).height).toBeCloseTo(36, 0);
    expect(await sized(studies.locator('.lo-fly-title'), 'font-size', 'font-weight')).toEqual({
      'font-size': '13px',
      'font-weight': '580',
    });
    for (const row of [studies.locator('.lo-fly-row').first(), studies.locator('[data-action="add-indicator"]')]) {
      expect(await sized(row, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '400' });
      expect((await boxOf(row)).height).toBeCloseTo(32, 0);
    }
    expect(await cutIn(studies)).toEqual([]);
    await page.keyboard.press('Escape');

    await chart.getByTestId('perps-chart-interval').click();
    const intervals = page.locator('.cc-interval-menu');
    await expect(intervals).toBeVisible();
    expect((await boxOf(intervals)).width).toBeCloseTo(230, 0);
    expect(await sized(intervals, 'border-top-color', 'border-top-left-radius')).toEqual({
      'border-top-color': rim,
      'border-top-left-radius': '8px',
    });
    const option = intervals.locator('.cc-interval-option').first();
    expect((await boxOf(option)).height).toBeCloseTo(30, 0);
    expect((await sized(option, 'font-size'))['font-size']).toBe('13px');
    expect(await cutIn(intervals)).toEqual([]);
  });
}
