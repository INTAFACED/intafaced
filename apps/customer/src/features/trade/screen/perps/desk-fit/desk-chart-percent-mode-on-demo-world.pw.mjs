import { expect, test } from '@playwright/test';
import { spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const scaleSays = (host) =>
  host.evaluate((element) => {
    const { chart } = window.__drawnCharts.findLast((one) => one.element === element);
    const main = chart
      .panes()[0]
      .getSeries()
      .find((one) => one.seriesType() === 'Candlestick' || one.seriesType() === 'Bar');
    const bars = main.data();
    const from = chart.timeScale().getVisibleRange()?.from ?? bars[0].time;
    const first = bars.find((bar) => bar.time >= from) ?? bars.at(-1);
    const format = main.priceFormatter();
    const lines = chart
      .panes()[0]
      .getSeries()
      .filter((one) => one.seriesType() === 'Line')
      .map((line) => {
        const at = line.data().find((point) => point.time === first.time);
        return at ? line.priceFormatter().format(at.value) : null;
      });
    return { first: format.format(first.close), last: format.format(bars.at(-1).close), lastClose: bars.at(-1).close, lines };
  });

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chart's percent mode reads every series as percent from the same start`, async ({ page }) => {
    await spyOnCharts(page);
    await openDesk(page, width, height, () => routeChartMarkets(page));
    const chart = page.getByTestId('perps-chart');
    const host = chart.getByTestId('pc-host');
    await expect.poll(async () => (await scaleSays(host).catch(() => null))?.last ?? '').toMatch(/^[\d,]+\.\d+$/);
    const prices = await scaleSays(host);

    const menu = chart.getByRole('button', { name: 'Comparisons', exact: true });
    await menu.click();
    const percent = chart.getByTestId('perps-chart-percent');
    await expect(percent).toHaveAttribute('aria-checked', 'false');
    await percent.click();
    await expect(percent).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => (await scaleSays(host)).first).toBe('0.00%');
    const read = await scaleSays(host);
    expect(read.last).toMatch(/^-?\d+\.\d{2}%$/);
    expect(read.lastClose).toBe(prices.lastClose);

    await chart.getByRole('button', { name: 'Add symbol', exact: true }).click();
    await chart.getByRole('textbox', { name: 'Find a market to compare' }).fill('ETH');
    await chart.getByRole('button', { name: 'ETH-PERP', exact: true }).click();
    await expect(chart.getByRole('button', { name: 'Remove ETH-PERP', exact: true })).toBeVisible();
    await expect(percent).toHaveAttribute('aria-checked', 'true');
    await expect(percent).toBeDisabled();
    await expect(percent).toContainText('Compared markets are always read in percent');
    await expect.poll(async () => scaleSays(host).then(({ first, lines }) => [first, lines])).toEqual(['0.00%', ['0.00%']]);

    await chart.getByRole('button', { name: 'Remove ETH-PERP', exact: true }).click();
    await expect(percent).toBeEnabled();
    await expect(percent).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => scaleSays(host).then(({ first, lines }) => [first, lines])).toEqual(['0.00%', []]);
    await percent.click();
    await expect(percent).toHaveAttribute('aria-checked', 'false');
    await expect.poll(async () => (await scaleSays(host)).last).toBe(prices.last);
  });
}
