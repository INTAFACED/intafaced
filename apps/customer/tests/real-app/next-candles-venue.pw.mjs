// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { openToTrade, numbersIn, fillTicket } from './next-front.mjs';
import { toUnits } from './stack.mjs';
const run = nextVenue('candles');
const wait = { timeout: 30000 };
// Catches a chart keeping the old candle under a new interval label, or plotting the wrong price from the exchange.
test('J-charts-desk-01 #2 and #7 check the right edge and walk the candles against the exchange at two intervals', async ({ page }) => {
  test.setTimeout(220000);
  page.setDefaultTimeout(30000);
  // Room for the row of intervals: a chart under 560 wide keeps them in its menu.
  await page.setViewportSize({ width: 1720, height: 1080 });
  const symbol = 'BTC-PERP';
  const { owner, privateKey } = await wallet(symbol);
  const entries = [];
  const now = Date.now() - 15000;
  for (const [offset, prices] of [
    [8, [59410, 59400, 59420, 59401]],
    [3, [59125, 59600, 59000, 59501]],
    [1, [59980, 60070, 59900, 60010]],
    [0, [60005, 60030, 60001, 60020]],
  ]) {
    for (const [i, price] of prices.entries())
      entries.push({
        price: String(price),
        tradedAt: new Date(now - offset * 3600000 + 1000 * i).toISOString(),
        amount: '0.01',
        takerSide: 'buy',
      });
  }
  expect((await testVenue('/test/seed-prints', { symbol, entries })).status).toBe(200);
  await openToTrade(page, run.read().listed, privateKey);
  await fillTicket(page, { market: symbol, side: 'long', size: '0.001', stop: '55000' });
  const group = page.getByRole('group', { name: 'Candle interval' }).first();
  const button = (where, name) => where.getByRole('button', { name, exact: true });
  const check = async (interval) => {
    const name = interval === '1w' ? '1W' : interval;
    await expect(button(group, name)).toHaveAttribute('aria-pressed', 'true', wait);
    const chart = page.getByRole('application', { name: new RegExp('^BTC chart, ' + name + '\\.') }).first();
    await expect(chart).toBeVisible(wait);
    const candles = (await venueRecord(owner, '/candles', { symbol, interval, limit: 10 })).value;
    expect(candles.length).toBeGreaterThan(0);
    const title = chart
      .locator('..')
      .getByRole('status')
      .filter({ hasText: /open .*high .*low .*close/i });
    const match = async (candle, key) => {
      const values = [candle.openPrice, candle.highPrice, candle.lowPrice, candle.closePrice].map(toUnits);
      await chart.press(key);
      await expect
        .poll(async () => {
          const text = await title.allTextContents();
          return numbersIn(text.join(' ')).slice(-4).map(toUnits);
        }, wait)
        .toEqual(values);
    };
    await expect(page.getByText('Loading candles…', { exact: true })).toHaveCount(0, wait);
    await match(candles.at(-1), 'End');
    if (interval === '1h') {
      expect(candles.length).toBeGreaterThan(1);
      await match(candles.at(-2), 'ArrowLeft');
      await match(candles.at(-1), 'ArrowRight');
    }
    return candles.at(-1);
  };
  await button(group, '1h').click();
  const hour = await check('1h');
  await button(group, 'All intervals').click();
  await button(page, '1W').click();
  const week = await check('1w');
  expect(toUnits(week.highPrice)).toBeGreaterThanOrEqual(toUnits(hour.highPrice));
  expect(week.closePrice).toBe(hour.closePrice);
  await button(group, '1h').click();
  expect(await check('1h')).toEqual(hour);
  expect((await venueRecord(owner, '/open-orders')).value).toEqual([]);
});
