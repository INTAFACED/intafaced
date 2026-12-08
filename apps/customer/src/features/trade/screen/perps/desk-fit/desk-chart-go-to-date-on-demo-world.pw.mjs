import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { drawnChart, mainSeries, spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const H = 3_600_000;
/** The TEST venue's first hourly candle: 1000 hours before the recording. Nothing older is answered. */
const FIRST = Math.floor(DEMO_NOW / H) * H - 1000 * H;

/**
 * The venue's older hourly candles (`before`), which the demo world's recording never read: TEST candles back to FIRST, as
 * the venue pages them, newest `limit` before `before`, and none before FIRST.
 */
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

// Issue 13043 (J-charts-desk-01 #5 moving onto the desk): "Jumps to a date → The chart shows that date or says there is no
// data that far back". From the chart's menu a person picks a date before the loaded candles: the chart reads older
// candles from the venue and centres the candle open at that moment. A date before the venue's first candle says there
// is no data that far back and names that candle; a date in the future says so. At a phone and at a laptop.
for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: go to date centres that date's candle, or says there is no data that far back`, async ({ page }) => {
    await spyOnCharts(page);
    await openDesk(page, width, height, () => routeOlderCandles(page));
    const chart = page.getByTestId('perps-chart');
    const host = chart.getByTestId('pc-host');
    await chart.getByTestId('perps-chart-interval').click();
    await page.getByTestId('perps-chart-interval-1h').click();
    await expect.poll(async () => mainSeries(await drawnChart(host))?.bars.length ?? 0).toBeGreaterThan(100);
    const loadedFrom = mainSeries(await drawnChart(host)).bars[0].time * 1000;

    const open = async () => {
      if (await chart.getByRole('form', { name: 'Go to date' }).isVisible()) return chart.getByRole('form', { name: 'Go to date' });
      await chart.getByRole('button', { name: 'Panel menu' }).click();
      await page.getByTestId('perps-chart-go-to-date').click();
      return chart.getByRole('form', { name: 'Go to date' });
    };
    // The date as the person's own clock writes it in the field.
    const local = (ms) =>
      page.evaluate((at) => {
        const d = new Date(at);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
      }, ms);
    const go = async (ms) => {
      const form = await open();
      await form.getByRole('textbox', { name: 'Go to date', exact: true }).fill(await local(ms));
      await form.getByRole('button', { name: 'Go', exact: true }).click();
    };

    // 600 hours back, older than every candle the chart has loaded: it reads back and centres the candle open then.
    const target = Math.floor(DEMO_NOW / H) * H - 600 * H;
    expect(target).toBeLessThan(loadedFrom);
    await go(target + 30 * 60_000);
    await expect(chart.getByTestId('perps-chart-date')).toHaveAttribute('data-centred', String(target));
    await expect
      .poll(async () => {
        const drawn = await drawnChart(host);
        const index = mainSeries(drawn).bars.findIndex((bar) => bar.time * 1000 === target);
        const middle = (drawn.range.from + drawn.range.to) / 2;
        return index >= 0 && Math.abs(middle - index) <= 1;
      })
      .toBe(true);
    await expect(chart.getByTestId('perps-chart-date-note')).toHaveCount(0);

    // Before the venue's first candle: no data that far back, and the first candle's time is named.
    await go(FIRST - 100 * H);
    const note = chart.getByTestId('perps-chart-date-note');
    await expect(note).toContainText('There’s no data that far back');
    await expect(note).toContainText(String(new Date(FIRST).getUTCFullYear()));
    expect(mainSeries(await drawnChart(host)).bars[0].time * 1000).toBe(FIRST);

    // A date in the future moves nothing and says so.
    await go(DEMO_NOW + 48 * H);
    await expect(note).toHaveText('That date is in the future.');
  });
}
