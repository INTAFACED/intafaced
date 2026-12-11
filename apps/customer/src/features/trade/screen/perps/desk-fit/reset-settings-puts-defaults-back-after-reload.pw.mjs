import { connectDeskWallet, cutIn, openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

async function resetSettings(page, width, height) {
  const phone = width < 720;
  await openDesk(page, width, height, async () => {
    await routeDeskSettings(page);
    await routeDeskSettings(page, 'ui.view');
  });
  let view = null;
  page.on('request', (request) => {
    if (!/\/preferences\.set(\?|$)/.test(request.url())) return;
    const body = JSON.parse(request.postData() ?? '{}');
    if (body.namespace === 'ui.view') view = body.value ?? null;
  });
  const viewWritten = (changed) =>
    expect
      .poll(() => [
        view?.accessibleColours ?? false,
        view?.hideBalances ?? false,
        view?.sounds?.loading ?? true,
        view?.sounds?.trading ?? false,
      ])
      .toEqual([changed, changed, !changed, changed]);
  const dialog = page.getByTestId('perps-settings');
  const tab = (id) => page.getByTestId(`perps-settings-tab-${id}`);
  const accessible = page.getByTestId('perps-settings-accessible');
  const privacy = page.getByTestId('perps-settings-privacy');
  const soundLoading = page.getByTestId('perps-settings-sound-loading');
  const soundTrading = page.getByTestId('perps-settings-sound-trading');
  const perpTif = page.getByTestId('perps-settings-tif-perpetual');
  const grid = page.getByTestId('perps-settings-chart-gridLines');
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png` }) : undefined;
  const openSettings = async () => {
    const key = page.getByTestId('perps-settings-key');
    if (phone && !(await key.isVisible())) await page.getByTestId('perps-bar-more').click();
    await key.click();
    await page.getByTestId('perps-menu-settings').click();
    await expect(dialog).toBeVisible();
  };
  const reload = async (changed) => {
    await viewWritten(changed);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await openSettings();
  };
  const expectAll = async (changed, gridDefault) => {
    await tab('display').click();
    await expect(accessible).toHaveAttribute('aria-checked', String(changed));
    await expect(privacy).toHaveAttribute('aria-checked', String(changed));
    if (changed) {
      await expect(soundLoading).not.toBeChecked();
      await expect(soundTrading).toBeChecked();
    } else {
      await expect(soundLoading).toBeChecked();
      await expect(soundTrading).not.toBeChecked();
    }
    await tab('orders').click();
    await expect(perpTif).toHaveAttribute('data-value', changed ? 'ALO' : '');
    await tab('chart-display').click();
    await expect(grid).toHaveAttribute('aria-checked', String(changed ? !gridDefault : gridDefault));
  };

  await openSettings();
  await expect(accessible).toHaveAttribute('aria-checked', 'false');
  await accessible.click();
  await expect(privacy).toHaveAttribute('aria-checked', 'false');
  await privacy.click();
  await expect(soundLoading).toBeChecked();
  await soundLoading.uncheck();
  await soundTrading.check();
  await tab('orders').click();
  await expect(perpTif).toHaveAttribute('data-value', '');
  await perpTif.getByRole('combobox').click();
  await perpTif.getByRole('option', { name: 'Post only', exact: true }).click();
  await expect(perpTif).toHaveAttribute('data-value', 'ALO');
  await tab('chart-display').click();
  const gridDefault = (await grid.getAttribute('aria-checked')) === 'true';
  await grid.click();
  await expectAll(true, gridDefault);

  await reload(true);
  await expectAll(true, gridDefault);

  await tab('reset').click();
  const reset = page.getByTestId('perps-settings-reset');
  await expect(reset).toBeVisible();
  await expect(reset.getByText('Reset settings?', { exact: true })).toBeVisible();
  expect(await cutIn(dialog)).toEqual([]);
  await shot('reset-settings-confirm');
  await page.getByTestId('perps-settings-reset-cancel').click();
  await expect(reset).toHaveCount(0);
  await expect(page.getByTestId('perps-settings-chart-display')).toBeVisible();
  await expectAll(true, gridDefault);
  await reload(true);
  await expectAll(true, gridDefault);

  await tab('reset').click();
  await page.getByTestId('perps-settings-reset-confirm').click();
  await expect(reset).toHaveCount(0);
  await expect(page.getByTestId('perps-settings-chart-display')).toBeVisible();
  await expect(page.getByTestId('perps-settings-reset-problem')).toHaveCount(0);
  await expectAll(false, gridDefault);
  await shot('reset-settings-done');

  await reload(false);
  await expectAll(false, gridDefault);
}

test('desk at 1440x900: Reset settings, cancelled, changes nothing; confirmed, puts every changed setting back to its default, kept after a reload', async ({
  page,
}) => {
  await resetSettings(page, 1440, 900);
});

test('desk at 390x844: Reset settings is reachable from the settings and puts every changed setting back to its default, kept after a reload', async ({
  page,
}) => {
  await resetSettings(page, 390, 844);
});
