import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The redesign's chart controls, in a real browser: auto-scale shows on, off after a drag on the price axis and
// on again from a press; a candle colour picked in Chart settings is kept after a reload; Shift with an arrow moves the
// focus between panels and does nothing while the person types in a field; a narrow chart shows one Range menu.
async function openChartDesk(page, { width, height }) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

test('desk at 1440x900: auto-scale reads on, off after a drag on the price axis, and on again from a press (#12903)', async ({ page }) => {
  await openChartDesk(page, { width: 1440, height: 900 });
  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  const autoscale = chart.getByTestId('perps-chart-autoscale');
  await expect(autoscale).toHaveAttribute('aria-pressed', 'true');
  // A drag down the price axis, at the plot's end edge, as a person stretches the scale.
  const box = await plot.boundingBox();
  const x = box.x + box.width - 20;
  const y = box.y + box.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 6 });
  await page.mouse.move(x, y + 120, { steps: 6 });
  await page.mouse.up();
  await expect(autoscale).toHaveAttribute('aria-pressed', 'false');
  await autoscale.click();
  await expect(autoscale).toHaveAttribute('aria-pressed', 'true');
});

test('desk at 1440x900: a candle colour picked in Chart settings is kept after a reload (#12903)', async ({ page }) => {
  await openChartDesk(page, { width: 1440, height: 900 });
  const openDisplay = async () => {
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-chart-display').click();
  };
  await openDisplay();
  const square = page.getByTestId('perps-settings-colour-body-up');
  await expect(square).toHaveAttribute('data-colour', 'up');
  await square.click();
  // Down's colour is refused for up.
  await expect(page.getByTestId('perps-settings-colour-down')).toBeDisabled();
  await page.getByTestId('perps-settings-colour-cyan').click();
  await expect(square).toHaveAttribute('data-colour', 'cyan');
  await page.reload();
  await connectDemoWallet(page, { signedIn: true });
  await openDisplay();
  await expect(page.getByTestId('perps-settings-colour-body-up')).toHaveAttribute('data-colour', 'cyan');
});

test('desk at 1440x900: Shift with an arrow moves the focus to another panel, and does nothing while typing in a field (#12903)', async ({
  page,
}) => {
  await openChartDesk(page, { width: 1440, height: 900 });
  const panelOfFocus = () => page.evaluate(() => document.activeElement?.closest('[data-panel]')?.getAttribute('data-panel') ?? null);
  await page.getByTestId('perps-chart').getByTestId('perps-chart-autoscale').focus();
  const first = await panelOfFocus();
  expect(first).not.toBeNull();
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(panelOfFocus).not.toBe(first);
  // Typing in a field on the desk (the first one shown in a panel): the keys stay with the field.
  const size = page.locator('[data-panel] input:visible').first();
  await size.focus();
  const typingIn = await panelOfFocus();
  await page.keyboard.press('Shift+ArrowDown');
  expect(await panelOfFocus()).toBe(typingIn);
  await expect(size).toBeFocused();
});

test('desk at 390x844: a narrow chart shows its ranges in one Range menu, not rows of buttons (#12903)', async ({ page }) => {
  await openChartDesk(page, { width: 390, height: 844 });
  const chart = page.getByTestId('perps-chart');
  await chart.getByTestId('perps-chart-foot').scrollIntoViewIfNeeded();
  await expect(chart.getByTestId('perps-chart-range-menu')).toBeVisible();
  await expect(chart.getByTestId('perps-chart-ranges')).toBeHidden();
  await chart.getByTestId('perps-chart-range-menu').click();
  await page.getByTestId('perps-chart-range-1W').click();
  await expect(chart.getByTestId('perps-chart-range-menu')).toContainText('1W');
});
