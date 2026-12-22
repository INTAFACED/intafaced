import { boxOf, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const middle = async (locator) => {
  const { top, height } = await boxOf(locator);
  return top + height / 2;
};
const apart = async (a, b) => (await middle(b)) - (await middle(a));
const near = (value, measure, what) => expect(Math.abs(value - measure), `${what}: ${value} against ${measure}`).toBeLessThanOrEqual(1);
const control = (page, id) => page.getByTestId(`perps-settings-chart-${id}`);
const row = (page, id) => control(page, id).locator('xpath=ancestor-or-self::*[self::label or @role="switch"][1]');

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chart Display page's rows and colour squares take the redesign's measures (S07a)`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskSettings(page));
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-chart-display').click();
    await expect(page.getByTestId('perps-settings-chart-display')).toBeVisible();

    const zoomTitle = control(page, 'zoom').locator(':scope > legend');
    near(await apart(zoomTitle, row(page, 'zoom-right')), 24, 'Zoom → To the right edge');
    near(await apart(row(page, 'zoom-right'), row(page, 'zoom-cursor')), 24, 'To the right edge → To the pointer');
    near(await apart(row(page, 'zoom-cursor'), row(page, 'snap')), 32, 'To the pointer → Snap crosshair to price');
    near(await apart(row(page, 'snap'), row(page, 'snapTo-open')), 24, 'Snap crosshair to price → Open');
    for (const [a, b] of [
      ['open', 'close'],
      ['close', 'ohlc'],
      ['ohlc', 'high'],
      ['high', 'low'],
    ])
      near(await apart(row(page, `snapTo-${a}`), row(page, `snapTo-${b}`)), 24, `${a} → ${b}`);
    near(await apart(row(page, 'snapTo-low'), row(page, 'gridLines')), 32, 'Low → Gridlines');
    near(await apart(row(page, 'gridLines'), row(page, 'gridMode-both')), 24, 'Gridlines → Vertical and horizontal');
    near(await apart(row(page, 'gridMode-both'), row(page, 'gridMode-vertical')), 24, 'Vertical and horizontal → Vertical only');
    near(await apart(row(page, 'gridMode-vertical'), row(page, 'gridMode-horizontal')), 24, 'Vertical only → Horizontal only');

    const colours = page.getByTestId('perps-settings-chart-colours');
    const coloursTitle = colours.locator(':scope > legend');
    const rows = colours.locator('.lo-color-row');
    await expect(rows).toHaveCount(4);
    near(await apart(row(page, 'gridMode-horizontal'), coloursTitle), 31, 'Horizontal only → Chart colours');
    near(await apart(coloursTitle, rows.nth(0)), 32, 'Chart colours → Candle body');
    for (const n of [1, 2]) near(await apart(rows.nth(n - 1), rows.nth(n)), 40, `colour row ${n - 1} → ${n}`);
    near(await apart(rows.nth(2), row(page, 'alertLevels')), 80, 'Candle wicks → Show alerts');

    const squares = colours.locator('.lo-swatch');
    await expect(squares).toHaveCount(8);
    for (const square of await squares.all()) {
      const box = await boxOf(square);
      near(box.width, 32, 'square width');
      near(box.height, 32, 'square height');
      expect(await sized(square, 'border-radius')).toEqual({ 'border-radius': '4px' });
    }
    const ticked = (await sized(rows.nth(0).locator('label'), 'color')).color;
    expect((await sized(rows.nth(3).locator('.lo-color-label'), 'color')).color).toBe(ticked);
  });
}
