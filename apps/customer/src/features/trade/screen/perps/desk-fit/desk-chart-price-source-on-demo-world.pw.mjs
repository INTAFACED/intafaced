import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { drawnChart, mainSeries, spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const H = 3_600_000;
const NOW_HOUR = Math.floor(DEMO_NOW / H) * H;
/** TEST mark samples, one an hour for 48 hours, each at a price no candle of the recording holds. */
const MARKS = Array.from({ length: 48 }, (_, n) => ({
  sampledAt: new Date(NOW_HOUR - (47 - n) * H + 60_000).toISOString(),
  price: String(71_000 + n * 7),
}));

/**
 * The venue's mark history (`/venue/price-history`), which the demo world's recording never read: `serves` names whether
 * the venue publishes one for the market, as a perpetual does and a cash spot market does not (`series: null` with its
 * reason).
 */
async function routeMarks(page, serves) {
  await page.route(/\/api\/v1\/venue\/price-history\?/, (route) => {
    const url = new URL(route.request().url());
    const symbol = url.searchParams.get('symbol');
    return route.fulfill({
      status: 200,
      json: {
        venueId: 'test-venue',
        asOf: new Date(DEMO_NOW).toISOString(),
        symbol,
        kind: 'mark',
        series: serves ? MARKS : null,
        reason: serves ? null : 'This market has no mark price.',
        test: true,
      },
    });
  });
}

// Issue 13043 (J-charts-desk-01 #6 moving onto the desk): "Changes the colour scheme and the price source (last, bid,
// mark) → Candle colours and theme follow; a source the market does not serve is refused with its reason". From the
// chart's menu a person picks Mark: the chart draws the venue's mark history in place of its candles. Bid, which no venue
// publishes, and Mark on a market with none are each refused with the reason, and the chart stays on last trade. At a
// phone and at a laptop.
for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chart's price source draws mark, and refuses a source the market does not serve`, async ({
    page,
  }) => {
    await spyOnCharts(page);
    await openDesk(page, width, height, () => routeMarks(page, true));
    const chart = page.getByTestId('perps-chart');
    const host = chart.getByTestId('pc-host');
    const body = chart.locator('.chart-body');
    const note = chart.getByTestId('perps-chart-source-note');
    await chart.getByTestId('perps-chart-interval').click();
    await page.getByTestId('perps-chart-interval-1h').click();
    await expect.poll(async () => mainSeries(await drawnChart(host))?.bars.length ?? 0).toBeGreaterThan(48);
    const lastCloses = new Set(mainSeries(await drawnChart(host)).bars.map((bar) => bar.close));
    const pick = async (source) => {
      await chart.getByRole('button', { name: 'Panel menu' }).click();
      await page.getByTestId(`perps-chart-source-${source}`).click();
    };
    const marks = new Set(MARKS.map((sample) => Number(sample.price)));

    // Mark: the chart draws the venue's mark samples, one bar an hour, and nothing else.
    await pick('mark');
    await expect(body).toHaveAttribute('data-source', 'mark');
    await expect
      .poll(async () => {
        const bars = mainSeries(await drawnChart(host))?.bars ?? [];
        return [bars.length, bars.every((bar) => [bar.open, bar.high, bar.low, bar.close].every((v) => marks.has(v)))];
      })
      .toEqual([MARKS.length, true]);
    await expect(note).toHaveCount(0);
    await chart.getByRole('button', { name: 'Panel menu' }).click();
    await expect(page.getByTestId('perps-chart-source-mark')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('perps-chart-go-to-date')).toBeDisabled();
    await page.keyboard.press('Escape');

    // Last again: the venue's candles come back.
    await pick('last');
    await expect(body).toHaveAttribute('data-source', 'last');
    await expect.poll(async () => (mainSeries(await drawnChart(host))?.bars ?? []).some((bar) => lastCloses.has(bar.close))).toBe(true);

    // Bid: no venue publishes a bid series; it is refused with that reason and the chart stays on last trade.
    await pick('bid');
    await expect(note).toContainText('Best bid is unavailable here');
    await expect(note).toContainText('last trade prices only');
    await expect(body).toHaveAttribute('data-source', 'last');
  });

  test(`desk at ${width}x${height}: Mark on a market whose venue publishes none is refused with its reason`, async ({ page }) => {
    await openDesk(page, width, height, () => routeMarks(page, false));
    const chart = page.getByTestId('perps-chart');
    const body = chart.locator('.chart-body');
    await expect(chart.getByTestId('pc-host')).toBeVisible();
    await chart.getByRole('button', { name: 'Panel menu' }).click();
    await page.getByTestId('perps-chart-source-mark').click();
    const note = chart.getByTestId('perps-chart-source-note');
    await expect(note).toContainText('Mark price is unavailable here: the venue publishes none for this market');
    await expect(note).toContainText('last trade prices only');
    await expect(body).toHaveAttribute('data-source', 'last');
    await expect(chart.getByTestId('pc-host')).toBeVisible();
  });
}
