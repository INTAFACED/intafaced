import { expect } from '@playwright/test';
import { connectDeskWallet, openDesk, routeChartMarkets, routeDeskSettings } from './desk-fit.test-util.mjs';
import { drawnChart, mainSeries, spyOnCharts } from './chart-drawn.test-util.mjs';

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

async function isOn(control) {
  return (await control.getAttribute('role')) === 'switch' ? (await control.getAttribute('aria-checked')) === 'true' : control.isChecked();
}
async function press(control, on) {
  const page = control.page();
  const seen = [];
  const hear = (r) => { if (/preferences\.set/.test(r.url())) seen.push(['req', Date.now(), r.postData()?.slice(0, 2000)]); };
  const heard = async (r) => { if (/preferences\.set/.test(r.url())) seen.push(['res', Date.now(), r.status()]); };
  const bad = (r) => { if (/preferences\.set/.test(r.url())) seen.push(['failed', Date.now(), r.failure()?.errorText]); };
  const con = (m) => seen.push(['console', m.type(), m.text().slice(0, 300)]);
  page.on('request', hear); page.on('response', heard); page.on('requestfailed', bad); page.on('console', con);
  const at = Date.now();
  await control.click();
  try {
    await expect.poll(() => isOn(control)).toBe(on);
  } catch (e) {
    const problem = await page.getByTestId('perps-settings-chart-problem').allInnerTexts();
    const html = await control.evaluate((el) => el.outerHTML);
    throw new Error('DBG ' + JSON.stringify({ at, problem, html, seen }) + '\n' + e.message);
  } finally {
    page.off('request', hear); page.off('response', heard); page.off('requestfailed', bad); page.off('console', con);
  }
}

export async function set(page, tab, wanted) {
  await settingsAt(page, tab);
  for (const [id, on] of wanted) {
    const control = page.getByTestId(`perps-settings-chart-${id}`);
    if ((await isOn(control)) !== on) await press(control, on);
  }
  await closeSettings(page);
}
export async function kept(page, tab, wanted) {
  await settingsAt(page, tab);
  for (const [id, on] of wanted) await expect.poll(() => isOn(page.getByTestId(`perps-settings-chart-${id}`)), id).toBe(on);
  await closeSettings(page);
}

export const drawn = (page) => drawnChart(host(page));
export const main = async (page) => mainSeries(await drawn(page));
