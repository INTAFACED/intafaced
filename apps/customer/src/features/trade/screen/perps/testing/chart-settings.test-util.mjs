import { expect } from '@playwright/test';
import { connectDeskWallet, openDesk, routeChartMarkets, routeDeskSettings } from './desk-fit.test-util.mjs';
import { drawnChart, mainSeries, spyOnCharts } from './chart-drawn.test-util.mjs';

/**
 * The perp desk's chart and its settings pages on the demo world, for the browser tests that press each chart setting
 * (intafaced#13831): the desk opened with every chart the app makes read back from the chart library itself
 * (testing/chart-drawn.test-util.mjs), the account's desk settings answered in memory so a change is kept across a reload, and the
 * settings opened at a page, set and read.
 */
export const chart = (page) => page.getByTestId('perps-chart');
export const host = (page) => chart(page).getByTestId('pc-host');

export async function deskAt(page, width, height) {
  await spyOnCharts(page);
  await openDesk(page, width, height, async () => {
    await routeDeskSettings(page);
    await routeChartMarkets(page);
  });
  await expect.poll(async () => mainSeries(await drawnChart(host(page)))?.bars.length ?? 0, { timeout: 20_000 }).toBeGreaterThan(20);
}

export async function reload(page) {
  await page.reload();
  await connectDeskWallet(page);
  await expect.poll(async () => mainSeries(await drawnChart(host(page)))?.bars.length ?? 0, { timeout: 20_000 }).toBeGreaterThan(20);
}

/** The desk's settings, open at one of its pages. */
export async function settingsAt(page, tab) {
  const key = page.getByTestId('perps-settings-key');
  if (!(await key.isVisible())) await page.getByTestId('perps-bar-more').click();
  await key.click();
  await page.getByTestId('perps-menu-settings').click();
  await page.getByTestId(`perps-settings-tab-${tab}`).click();
  await expect(page.getByTestId(`perps-settings-${tab}`)).toBeVisible();
}
export async function closeSettings(page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-settings')).toHaveCount(0);
}

/** A switch row, a tick box or a radio button on the settings page, by its test id: whether it is on. */
async function isOn(control) {
  return (await control.getAttribute('role')) === 'switch' ? (await control.getAttribute('aria-checked')) === 'true' : control.isChecked();
}
/** Presses a switch row, a tick box or a radio button and waits until it reads `on`. */
async function press(control, on) {
  await control.click();
  await expect.poll(() => isOn(control)).toBe(on);
}

/** Opens the settings at `tab`, sets each control there (test id suffix → on), and closes them. */
export async function set(page, tab, wanted) {
  await settingsAt(page, tab);
  for (const [id, on] of wanted) {
    const control = page.getByTestId(`perps-settings-chart-${id}`);
    if ((await isOn(control)) !== on) await press(control, on);
  }
  await closeSettings(page);
}
/** After a reload: each control on `tab` reads as set. */
export async function kept(page, tab, wanted) {
  await settingsAt(page, tab);
  for (const [id, on] of wanted) await expect.poll(() => isOn(page.getByTestId(`perps-settings-chart-${id}`)), id).toBe(on);
  await closeSettings(page);
}

export const drawn = (page) => drawnChart(host(page));
export const main = async (page) => mainSeries(await drawn(page));
