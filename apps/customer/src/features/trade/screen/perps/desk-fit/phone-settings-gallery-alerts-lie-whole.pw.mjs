import { cutIn, openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13015: on a phone, every one of these lies whole in the window, nothing cut.
test('desk at 390x844: the settings, the shortcuts, the gallery, the layouts and the alerts lie whole in the window, nothing cut', async ({
  page,
}) => {
  await openDesk(page, 390, 844, () => routeDeskSettings(page));
  const more = page.getByTestId('perps-bar-more');
  await more.click();
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  const dialog = page.getByTestId('perps-settings');
  for (const tab of ['display', 'orders', 'daily-loss', 'chart-display', 'chart-price', 'chart-data', 'chart-trading']) {
    await page.getByTestId(`perps-settings-tab-${tab}`).click();
    await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
    expect(await cutIn(dialog), tab).toEqual([]);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  if (!(await page.getByTestId('perps-settings-key').isVisible())) await more.click();
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-shortcuts').click();
  const shortcuts = page.getByTestId('perps-shortcuts');
  for (const tab of ['general', 'trading', 'chart']) {
    await page.getByTestId(`perps-shortcuts-tab-${tab}`).click();
    expect(await cutIn(shortcuts), tab).toEqual([]);
    // Each shortcut's keys on its own row, beside its words.
    const rows = await shortcuts
      .locator('.lo-kb-row')
      .evaluateAll((all) =>
        all.map((row) => [row.querySelector('dt').getBoundingClientRect(), row.querySelector('dd').getBoundingClientRect()]),
      );
    for (const [words, keys] of rows) expect(keys.left, tab).toBeGreaterThanOrEqual(words.right - 0.5);
  }
  await page.keyboard.press('Escape');
  await expect(shortcuts).toHaveCount(0);
  if (!(await page.getByTestId('perps-panel-add').isVisible())) await more.click();
  await page.getByTestId('perps-panel-add').click();
  expect(await cutIn(page.getByTestId('perps-gallery'))).toEqual([]);
  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-layout-add').click();
  expect(await cutIn(page.getByTestId('perps-presets'))).toEqual([]);
  await page.getByTestId('perps-layout-add').click();
  if (!(await page.getByTestId('perps-alerts-bell').isVisible())) await more.click();
  await page.getByTestId('perps-alerts-bell').click();
  await page.getByTestId('perps-alerts-new').click();
  expect(await cutIn(page.getByTestId('perps-alert-dialog'))).toEqual([]);
});
