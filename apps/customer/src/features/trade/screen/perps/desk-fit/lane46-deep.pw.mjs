import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { drawnChart, mainSeries, spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const H = 3_600_000;
const FIRST = Math.floor(DEMO_NOW / H) * H - 1000 * H;

async function routeOlderCandles(page) {
  await page.route(/\/api\/v1\/venue\/candles\?.*before=/, (route) => {
    const url = new URL(route.request().url());
    const before = Date.parse(url.searchParams.get('before'));
    const limit = Number(url.searchParams.get('limit'));
    url.searchParams.delete('before');
    const recorded = demoAnswer(url.toString(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    if (!recorded || url.searchParams.get('interval') !== '1h') return route.fallback();
    const end = Math.ceil(before / H) * H;
    const value = [];
    for (let t = Math.max(FIRST, end - limit * H); t < end; t += H)
      value.push({
        openAt: new Date(t).toISOString(),
        openPrice: '60000',
        highPrice: '60100',
        lowPrice: '59900',
        closePrice: '60050',
        baseVolume: '1',
      });
    return route.fulfill({ status: 200, json: { ...recorded.json, value } });
  });
}


const study = (kind, inputs, color) => ({ id: kind + '-1', kind, inputs, color, hiddenOn: [] });
test('lane46 deep: averages of 200 and an old anchor are drawn at once', async ({ page }) => {
  test.setTimeout(120_000);
  await spyOnCharts(page);
  const errors = [];
  const asked = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (/venue\/(chart-)?candles/.test(r.url())) asked.push(new URL(r.url()).search); });
  const anchor = (FIRST + 400 * H) / 1000;
  const value = { chart: {
    studies: { studies: [study('ema', { period: '200', source: 'close' }, 'ma-1'), study('sma', { period: '200', source: 'close' }, 'ma-3')], remembered: { volume: { inputs: {}, color: 'ma-1' } }, legendAlways: false },
    drawings: { 'BTC-PERP': { version: 1, drawings: [{ id: 'd1', kind: 'anchoredVwap', points: [{ time: anchor, price: '60000' }], tone: 'accent', locked: false, hidden: false }], groups: [], hiddenAll: false } },
  } };
  await openDesk(page, 1440, 900, async () => { await routeDeskSettings(page, 'trade.desk.settings', value); await routeOlderCandles(page); });
  const chart = page.getByTestId('perps-chart');
  const host = chart.getByTestId('pc-host');
  await chart.getByTestId('perps-chart-interval').click();
  asked.length = 0;
  await page.getByTestId('perps-chart-interval-1h').click();
  const labels = chart.getByTestId('study-price-labels').locator('p');
  await expect(labels).toHaveText([/^EMA 200\s*[\d.]+$/, /^SMA 200\s*[\d.]+$/], { timeout: 20_000 });
  await expect.poll(() => host.evaluate((el) => el.readDrawnLines().flatMap((one) => one.texts.map((t) => t.text)).join())).toMatch(/^VWAP [\d.]+$/);
  await page.waitForTimeout(4_000);
  const drawn = await drawnChart(host);
  console.log('LANE46 ' + JSON.stringify({ name: 'deep', said: await labels.allInnerTexts(), bars: mainSeries(drawn).bars.length, range: drawn.range, asked, errors }));
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: process.env.PERPS_FIT_SHOTS + '/46-deep-1440.png' });
  expect(errors).toEqual([]);
});
