import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { closeSettings, deskAt, set, settingsAt } from '../testing/chart-settings.test-util.mjs';

useDemoNode();

test('desk at 390x844: every chart settings page is reached, and every switch, tick, choice and key on it lies whole on the screen and takes a press', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await deskAt(page, 390, 844);
  await set(page, 'chart-display', [['snap', true]]);
  await set(page, 'chart-price', [['studyMarkers', true]]);
  const NOT_DRAWN = new Set(['perps-settings-chart-showName', 'perps-settings-chart-orderButton']);
  const reached = [];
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
      const target = (await control.evaluate((el) => el.tagName === 'INPUT')) ? control.locator('xpath=ancestor::label[1]') : control;
      await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await expect(target, `${id}${also}`).toBeInViewport({ ratio: 1 });
      await expect(head, `the settings' head with ${id}${also} in view`).toBeInViewport({ ratio: 1 });
      if (id === 'perps-settings-chart-optionPositions') await expect(page.getByTestId(`${id}-tip`), id).toBeInViewport({ ratio: 1 });
      if (NOT_DRAWN.has(id)) {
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
  for (const mode of ['bars', 'line', 'area']) {
    await set(page, 'chart-display', [[`mode-${mode}`, true]]);
    await settingsAt(page, 'chart-display');
    await expect(page.getByTestId(`perps-settings-chart-${mode === 'bars' ? 'barColour' : `${mode}Colour`}`)).toBeVisible();
    await whole('chart-display', ` (${mode})`);
    await closeSettings(page);
  }
  await settingsAt(page, 'chart-display');
  await page.getByTestId('perps-settings-colour-body-up').click();
  const grid = page.getByTestId('perps-settings-colour-grid').getByRole('button');
  await expect(grid).toHaveCount(7);
  for (let i = 0; i < 7; i += 1) {
    const colour = grid.nth(i);
    await expect(colour).toBeInViewport({ ratio: 1 });
    if (await colour.isEnabled()) await colour.click({ trial: true });
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-settings-colour-grid'), 'Escape closes the open colours first').toHaveCount(0);
  await closeSettings(page);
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
