import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { closeSettings, deskAt, set, settingsAt } from '../testing/chart-settings.test-util.mjs';

useDemoNode();

// Issue 13831: at a 390x844 phone every chart settings page (Display, Price, Data, Trading) is reached, and every switch,
// tick, choice, colour and Reset key on it lies whole on the screen once scrolled to, with the dialog's head whole above
// it, and takes a press; the two switches the desk's chart does not draw are shown off with why, and the option positions
// tick, which nothing can read, is shown off with its (i) whole beside it.

test('desk at 390x844: every chart settings page is reached, and every switch, tick, choice and key on it lies whole on the screen and takes a press', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await deskAt(page, 390, 844);
  // The ticks and choices under a switch wait for it: snap and indicators start off, so they are turned on first.
  await set(page, 'chart-display', [['snap', true]]);
  await set(page, 'chart-price', [['studyMarkers', true]]);
  // The two switches the desk's chart does not draw stay shown off, with why (DeskChartSettings.tsx `drawn={false}`).
  const NOT_DRAWN = new Set(['perps-settings-chart-showName', 'perps-settings-chart-orderButton']);
  // The tick for option positions on the underlying: no option position can be read, so it is off, its (i) saying why.
  const OFF_WITH_TIP = new Set(['perps-settings-chart-optionPositions']);
  const reached = [];
  /** Every control on the page shown now: whole on the screen once scrolled to, and pressable. */
  const whole = async (tab, also = '') => {
    const pageRoot = page.getByTestId(`perps-settings-${tab}`);
    const head = page.getByTestId('perps-settings').getByRole('heading').first();
    const controls = pageRoot.locator(
      '[role="switch"], input[type="checkbox"], input[type="radio"], [data-testid^="perps-settings-colour-"][data-colour], .lo-reset',
    );
    const count = await controls.count();
    expect(count, tab).toBeGreaterThan(0);
    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i);
      const id = (await control.getAttribute('data-testid')) ?? `${tab} reset`;
      // A tick or choice is pressed on its row, the label around it.
      const target = (await control.evaluate((el) => el.tagName === 'INPUT')) ? control.locator('xpath=ancestor::label[1]') : control;
      // Scrolled to as a person scrolls the page to it: into the middle of what shows.
      await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await expect(target, `${id}${also}`).toBeInViewport({ ratio: 1 });
      // Scrolled to, the control moves within the page's own scroll area: the dialog's head stays whole above it.
      await expect(head, `the settings' head with ${id}${also} in view`).toBeInViewport({ ratio: 1 });
      if (OFF_WITH_TIP.has(id)) {
        await expect(control, id).toBeDisabled();
        await expect(page.getByTestId(`${id}-tip`), id).toBeInViewport({ ratio: 1 });
      } else if (NOT_DRAWN.has(id)) {
        await expect(control, id).toBeDisabled();
        await expect(control.locator('.lo-order-sublabel'), id).toBeVisible();
      } else {
        await expect(control, `${id}${also}`).toBeEnabled();
        await target.click({ trial: true });
      }
      reached.push(id);
    }
  };
  for (const tab of ['chart-display', 'chart-price', 'chart-data', 'chart-trading']) {
    await settingsAt(page, tab);
    await whole(tab);
    await closeSettings(page);
  }
  // Each chart type's own colour choice shows under the type: bars, line and area in turn.
  for (const mode of ['bars', 'line', 'area']) {
    await set(page, 'chart-display', [[`mode-${mode}`, true]]);
    await settingsAt(page, 'chart-display');
    await expect(page.getByTestId(`perps-settings-chart-${mode === 'bars' ? 'barColour' : `${mode}Colour`}`)).toBeVisible();
    await whole('chart-display', ` (${mode})`);
    await closeSettings(page);
  }
  // A candle part's colour grid, opened on the phone: every colour in it whole on the screen and pressable.
  await settingsAt(page, 'chart-display');
  await page.getByTestId('perps-settings-colour-body-up').click();
  const grid = page.getByTestId('perps-settings-colour-grid').getByRole('button');
  await expect(grid).toHaveCount(7);
  for (let i = 0; i < 7; i += 1) {
    const colour = grid.nth(i);
    await expect(colour).toBeInViewport({ ratio: 1 });
    if (await colour.isEnabled()) await colour.click({ trial: true });
  }
  await closeSettings(page);
  // Every page's every switch, tick and choice was reached (the colour choices once per type).
  for (const id of [
    'perps-settings-chart-zoom-right',
    'perps-settings-chart-snapTo-ohlc',
    'perps-settings-chart-gridMode-vertical',
    'perps-settings-chart-candleWick',
    'perps-settings-chart-alertLevels',
    'perps-settings-chart-mode-area',
    'perps-settings-chart-barColour-updown',
    'perps-settings-chart-lineColour-cyan',
    'perps-settings-chart-areaColour-pink',
    'perps-settings-colour-other-down',
    'perps-settings-chart-highLow-on',
    'perps-settings-chart-mainName',
    'perps-settings-chart-countdown',
    'perps-settings-chart-compareName',
    'perps-settings-chart-studyLastLabel',
    'perps-settings-chart-showName',
    'perps-settings-chart-logScale',
    'perps-settings-chart-showTime',
    'perps-settings-chart-showChange',
    'perps-settings-chart-timeScale',
    'perps-settings-chart-openOrders',
    'perps-settings-chart-orderKinds-market',
    'perps-settings-chart-orderKinds-trailingStop',
    'perps-settings-chart-openPositions',
    'perps-settings-chart-pnlUnit-percent',
    'perps-settings-chart-optionPositions',
    'perps-settings-chart-stackLabels',
    'perps-settings-chart-optionOrders',
    'perps-settings-chart-orderButton',
    'perps-settings-chart-trading-reset',
  ])
    expect(reached, id).toContain(id);
});
