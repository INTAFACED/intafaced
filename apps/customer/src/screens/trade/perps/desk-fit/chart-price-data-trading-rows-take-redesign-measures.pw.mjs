import { boxOf, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921: the settings' chart Price, Data and Trading pages lay their rows out as the redesign's pictures do (S07b-d;
// px at its 1710x985, the same at 1440): the countdown is the fourth tick under the main market; ticks sit at their
// switch's own edge, the first tick's middle 25 under the switch's and each next 26 on, a radio's 24; a switch's middle
// 33 under the tick before it and 32 under a switch or radio; a section title's middle 24 above a radio's and 32 above a switch's.
// A switch under a section title has regular words; one heading its own group stays bold.

/** The middle of a row, from the top of the page. */
const middle = async (locator) => {
  const { top, height } = await boxOf(locator);
  return top + height / 2;
};
const apart = async (a, b) => (await middle(b)) - (await middle(a));
/** Within 1px of the picture's measure (the pictures read to ±0.5px). */
const near = (value, measure) => expect(Math.abs(value - measure), `${value} against ${measure}`).toBeLessThanOrEqual(1);
const control = (page, id) => page.getByTestId(`perps-settings-chart-${id}`);
/** The row a tick box or radio sits in (its label), or the switch row itself. */
const row = (page, id) => control(page, id).locator('xpath=ancestor-or-self::*[self::label or @role="switch"][1]');

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chart Price, Data and Trading pages' rows take the redesign's measures (S07b-d)`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeDeskSettings(page));
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    const tab = async (id) => {
      await page.getByTestId(`perps-settings-tab-${id}`).click();
      await expect(page.getByTestId(`perps-settings-${id}`)).toBeVisible();
      return page.getByTestId(`perps-settings-${id}`);
    };

    // ── Price (S07b) ──
    const price = await tab('chart-price');
    const titles = price.locator('.lo-section-title');
    await expect(titles.first()).toHaveText('High and low price');
    near(await apart(titles.first(), row(page, 'highLow-on')), 24);
    near(await apart(row(page, 'highLow-on'), row(page, 'highLow-off')), 24);
    const markers = titles.filter({ hasText: 'Markers' });
    near(await apart(row(page, 'highLow-off'), markers), 32);
    near(await apart(markers, row(page, 'mainMarkers')), 32);

    // The main market's four ticks, the countdown last, at the switch's own edge.
    const mainTicks = ['mainPriceLine', 'mainPriceLabel', 'mainName', 'countdown'];
    await expect(control(page, 'countdown')).toHaveAttribute('type', 'checkbox');
    near(await apart(row(page, 'mainMarkers'), row(page, mainTicks[0])), 25);
    for (let n = 1; n < mainTicks.length; n++) near(await apart(row(page, mainTicks[n - 1]), row(page, mainTicks[n])), 26);
    const edge = (await boxOf(row(page, 'mainMarkers'))).left;
    for (const id of mainTicks) expect((await boxOf(control(page, id))).left, id).toBeCloseTo(edge, 0);
    near(await apart(row(page, 'countdown'), row(page, 'compareMarkers')), 33);
    near(await apart(row(page, 'compareMarkers'), row(page, 'comparePriceLine')), 25);
    near(await apart(row(page, 'compareName'), row(page, 'studyMarkers')), 33);
    near(await apart(row(page, 'studyMarkers'), row(page, 'studyLastLine')), 25);
    for (const id of ['mainMarkers', 'compareMarkers', 'studyMarkers', 'priceScale'])
      expect(await sized(row(page, id).locator('.lo-row-label'), 'font-weight'), id).toEqual({ 'font-weight': '400' });

    // ── Data (S07c): under a title, switches 32 apart with regular words ──
    const data = await tab('chart-data');
    near(await apart(data.locator('.lo-section-title').first(), row(page, 'showTime')), 32);
    near(await apart(row(page, 'showTime'), row(page, 'showChange')), 32);
    expect(await sized(row(page, 'showTime').locator('.lo-row-label'), 'font-weight')).toEqual({ 'font-weight': '400' });

    // ── Trading (S07d): bold switches heading their groups, ticks and radios under them ──
    await tab('chart-trading');
    expect(await sized(row(page, 'openOrders').locator('.lo-row-label'), 'font-weight')).toEqual({ 'font-weight': '700' });
    const kinds = page.locator('[data-testid^="perps-settings-chart-orderKinds-"]');
    expect(await kinds.count()).toBe(5);
    const kindRow = (n) => kinds.nth(n).locator('xpath=ancestor::label[1]');
    near(await apart(row(page, 'openOrders'), kindRow(0)), 25);
    expect((await boxOf(kinds.first())).left).toBeCloseTo((await boxOf(row(page, 'openOrders'))).left, 0);
    near(await apart(kindRow(4), row(page, 'openPositions')), 33);
    near(await apart(row(page, 'openPositions'), row(page, 'pnlUnit-amount')), 24);
    near(await apart(row(page, 'pnlUnit-amount'), row(page, 'pnlUnit-percent')), 24);
    // Include option positions on underlying: a tick at the radios' edge, 25 under Open P&L % and 33 over Stack labels.
    near(await apart(row(page, 'pnlUnit-percent'), row(page, 'optionPositions')), 25);
    expect((await boxOf(control(page, 'optionPositions'))).left).toBeCloseTo((await boxOf(control(page, 'pnlUnit-percent'))).left, 0);
    near(await apart(row(page, 'optionPositions'), row(page, 'stackLabels')), 33);
  });
}
