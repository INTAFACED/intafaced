import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { closeSettings, settingsAt } from '../testing/chart-settings.test-util.mjs';

useDemoNode();

// Issue 13828: on the demo world as it is (no test answers of its own, as the daily desk-parity reading opens it), desk
// settings' Orders page and the chart's drawing tools draw their content, never their read-failed state: the demo world
// answered the desk's settings record with another record's answer, so both showed "Try again". At the redesign's window
// and at a phone.
for (const [width, height] of [
  [1710, 985],
  [390, 844],
]) {
  test(`desk at ${width}x${height} on the demo world: the Orders page and the drawing tools draw their content, no "Try again"`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const tryAgain = page.getByRole('button', { name: 'Try again', exact: true });

    await settingsAt(page, 'orders');
    const settings = page.getByTestId('perps-settings');
    await expect(settings.getByTestId('perps-settings-tif-perpetual')).toBeVisible();
    await expect(settings.getByTestId('perps-settings-tab-display')).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Close settings', exact: true })).toBeVisible();
    await expect(settings.getByRole('alert')).toHaveCount(0);
    await expect(tryAgain).toHaveCount(0);
    // Each list shows one chevron, as the redesign's (S06): the kit's own mark is not drawn beside the desk's.
    const list = settings.locator('.lo-select-wrap').first();
    await expect(list.locator('.lt-select-mark')).toBeHidden();
    expect(await list.evaluate((n) => getComputedStyle(n, '::after').content)).not.toBe('none');
    await closeSettings(page);

    const chart = page.getByTestId('perps-chart');
    await chart.getByTestId('perps-chart-drawings').click();
    const fly = chart.getByTestId('perps-fly-drawings');
    await expect(fly).toBeVisible();
    await expect(fly.getByRole('button', { name: 'Lines', exact: true })).toBeVisible();
    await expect(fly.getByRole('button', { name: 'Shapes', exact: true })).toBeVisible();
    await expect(fly.getByTestId('perps-drawings-unread')).toHaveCount(0);
    await expect(tryAgain).toHaveCount(0);
  });
}
