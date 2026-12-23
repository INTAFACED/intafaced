import { expect, test } from '@playwright/test';
import { drawnChart, spyOnCharts } from '../testing/chart-drawn.test-util.mjs';
import { openWindow, picture, row, venueAnswers } from '../testing/command-window.test-util.mjs';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const PRICES = { 'BTC-PERP': [10_000, 200_000], 'ETH-PERP': [500, 9_000] };
const SAVES = /preferences\.set|price-alerts|\/venue\/(orders|actions|cancel|submit)|exchange/;

const marketDrawn = async (chart) => {
  const { series } = await drawnChart(chart.getByTestId('pc-host'));
  const { close } = series.find((one) => one.type === 'Candlestick').last;
  return Object.keys(PRICES).find((one) => close >= PRICES[one][0] && close <= PRICES[one][1]);
};
const viewOf = async (chart) => JSON.stringify((await drawnChart(chart.getByTestId('pc-host'))).range);

// Catches: an order for the market that was only looked at, or one market's candles under another's name; the two charts, the ticket and the address meet only in a running desk.
test('desk at 1710x980: the arrows in ⌘K show each market on the chart, and Esc leaves the order, the address and the chart as they were', async ({
  page,
}) => {
  await spyOnCharts(page);
  const saves = [];
  const { input } = await openWindow(page, { width: 1710, height: 980, answers: venueAnswers });
  page.on('request', (request) => {
    if (request.method() !== 'GET' && SAVES.test(request.url())) saves.push(request.url());
  });
  const chart = page.getByTestId('perps-chart');
  const preview = page.getByTestId('perps-chart-preview');
  const ticket = page.getByTestId('perps-ticket').locator('.pd-panel-head input');
  const kept = () => page.evaluate(() => JSON.stringify([location.href, history.length, { ...localStorage }]));
  await expect.poll(() => marketDrawn(chart)).toBe('BTC-PERP');
  const before = [await kept(), await viewOf(chart)];

  await expect(row(page, 'BTC-PERP')).toHaveAttribute('aria-selected', 'true');
  await expect(preview).toHaveCount(0);
  await input.press('ArrowDown');
  await expect(row(page, 'ETH-PERP')).toHaveAttribute('aria-selected', 'true');
  await expect(preview.locator('input.chart-symbol')).toHaveValue('ETH-PERP');
  await expect.poll(() => marketDrawn(preview)).toBe('ETH-PERP');
  await expect(ticket).toHaveValue('BTC-PERP');
  expect(await marketDrawn(chart)).toBe('BTC-PERP');
  await picture(page, 'steps-to-eth');

  await input.fill('eth');
  await expect(row(page, 'ETH-PERP')).toHaveAttribute('aria-selected', 'true');
  await input.press('ArrowDown');
  await expect(row(page, 'Your Ethereum short')).toHaveAttribute('aria-selected', 'true');
  await expect(preview.locator('input.chart-symbol'), 'a row that is no market leaves the chart where it is').toHaveValue('ETH-PERP');

  await input.fill('buy 1 eth');
  await expect(preview).toHaveCount(0);
  await input.fill('');
  await input.press('ArrowDown');
  await expect(preview).toBeVisible();
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  expect([await kept(), await viewOf(chart)]).toEqual(before);
  expect(saves).toEqual([]);

  await page.keyboard.press('Control+k');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await expect(ticket).toHaveValue('ETH-PERP');
  await expect.poll(() => marketDrawn(chart)).toBe('ETH-PERP');
});
