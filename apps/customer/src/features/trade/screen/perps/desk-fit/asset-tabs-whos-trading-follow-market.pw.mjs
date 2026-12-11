import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The Asset panel used on the desk (intafaced issue 13327): the browser checks measured it and never pressed its tabs.
// Each tab shows its own figures for the desk's market and follows the market when it changes; Who's trading names the
// window its figures cover, and a refused read says so with no figure drawn. Every read is answered with TEST figures
// that differ per market and window, so a panel that keeps the last market's or window's figures fails here.

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const today = Math.floor(DEMO_NOW / DAY_MS) * DAY_MS;

/**
 * Each market's TEST candles: 100 days, each opening at `open` and swinging between `low` and `high` (BTC 4% of its
 * open, ETH 3%), one closing up at `rise` and one down at `fall`; and 24 hours flat at `hour`, one reaching
 * `hourHigh` and one `hourLow`.
 */
const CANDLES = {
  'BTC-PERP': {
    open: '50000',
    high: '51000',
    low: '49000',
    close: '50500',
    rise: '55000',
    fall: '47500',
    volume: '1200',
    hour: '59500',
    hourLow: '58000',
    hourHigh: '61000',
  },
  'ETH-PERP': {
    open: '3000',
    high: '3060',
    low: '2970',
    close: '3030',
    rise: '3090',
    fall: '2940',
    volume: '25000',
    hour: '3000',
    hourLow: '2900',
    hourHigh: '3100',
  },
};
const candle = (at, c, { open = c.open, high = c.high, low = c.low, close = c.close } = {}) => ({
  openAt: iso(at),
  openPrice: open,
  highPrice: high,
  lowPrice: low,
  closePrice: close,
  baseVolume: c.volume,
});
function candlesOf(symbol, interval) {
  const c = CANDLES[symbol];
  if (interval === '1h')
    return Array.from({ length: 24 }, (_, i) =>
      candle(DEMO_NOW - (24 - i) * HOUR_MS, c, {
        open: c.hour,
        high: i === 3 ? c.hourHigh : c.hour,
        low: i === 9 ? c.hourLow : c.hour,
        close: c.hour,
      }),
    );
  return Array.from({ length: 100 }, (_, i) =>
    candle(today - (99 - i) * DAY_MS, c, i === 50 ? { high: c.rise, close: c.rise } : i === 60 ? { low: c.fall, close: c.fall } : {}),
  );
}

/** Who took liquidity: bought, sold, the differential, trades, buy-initiated, sell-initiated. ETH-PERP's 24 hours is refused. */
const WHOS = {
  'BTC-PERP': { '1h': ['12.5', '7.25', '5.25', 40, 25, 15], '24h': ['310.5', '402.75', '-92.25', 912, 401, 511] },
  'ETH-PERP': { '1h': ['220', '180.5', '39.5', 61, 33, 28] },
};
const WINDOW_MS = { '5m': 300_000, '1h': HOUR_MS, '24h': DAY_MS };

async function routeAssetReads(page) {
  await page.route(/\/api\/v1\/venue\/chart-candles\?/, (route) => {
    const url = new URL(route.request().url());
    const symbol = url.searchParams.get('symbol');
    const read = `${url.searchParams.get('interval')}:${url.searchParams.get('limit')}`;
    if (!CANDLES[symbol] || !['1h:24', '1d:365'].includes(read)) return route.fallback();
    const value = candlesOf(symbol, read.split(':')[0]);
    return route.fulfill({ json: { venueId: 'test', asOf: iso(DEMO_NOW), test: true, depth: 1, value } });
  });
  await page.route(/\/api\/v1\/venue\/analytics\?/, (route) => {
    const url = new URL(route.request().url());
    const [symbol, window] = [url.searchParams.get('symbol'), url.searchParams.get('window')];
    const one = WHOS[symbol]?.[window];
    if (!one)
      return route.fulfill({
        status: 503,
        json: { code: 'Unavailable', message: 'TEST: the venue did not answer.', intafacedCode: 'trade.venue_unavailable' },
      });
    const [buyVolume, sellVolume, aggressorDifferential, trades, buyTrades, sellTrades] = one;
    const from = iso(DEMO_NOW - WINDOW_MS[window]);
    const [high, low, complete, coveredFrom] = [null, null, true, null];
    const figures = { trades, buyTrades, sellTrades, buyVolume, sellVolume, aggressorDifferential, high, low, complete, coveredFrom };
    return route.fulfill({
      json: { venueId: 'test', asOf: iso(DEMO_NOW), test: true, symbol, window, from, to: iso(DEMO_NOW), ...figures },
    });
  });
}

/** A window's line as Who's trading names it: its words, then its first and last minute in UTC. */
const windowLine = (words, window) =>
  `Window: ${words}, ${iso(DEMO_NOW - WINDOW_MS[window])
    .slice(0, 16)
    .replace('T', ' ')} to ${iso(DEMO_NOW).slice(0, 16).replace('T', ' ')} UTC`;

test('desk at 1440x900: each Asset tab shows its own figures for the desk market, Who’s trading names its window, and both follow the market', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeAssetReads(page);
  });
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
  const asset = page.getByTestId('perps-asset');
  const tab = (symbol, name) => asset.getByRole('group', { name: `${symbol} detail` }).getByRole('button', { name, exact: true });
  const figure = (label) => asset.locator('.vol-pair', { has: page.locator('dt').getByText(label, { exact: true }) }).locator('dd');
  const range = (head) =>
    asset.locator('.scan-section', { has: page.getByRole('heading', { name: head, exact: true }) }).locator('.range-labels');
  const windowKey = (name) => asset.getByRole('group', { name: 'Window' }).getByRole('button', { name, exact: true });

  // BTC-PERP, the market the desk opens on. Summary: the day's range from its hours, the year's from its days held open
  // to the mark (59,990), volume averaged over whole days, and open interest, each in BTC.
  await tab('BTC-PERP', 'Summary').click();
  await expect(range('24h')).toContainText('L 58,000');
  await expect(range('24h')).toContainText(/61,000(\.0+)? H/);
  await expect(range('52W')).toContainText('L 47,500');
  await expect(range('52W')).toContainText(/59,990(\.0+)? H/);
  await expect(figure('7D avg')).toHaveText('1.2K BTC');
  await expect(figure('30D avg')).toHaveText('1.2K BTC');
  await expect(figure('Open interest')).toHaveText('28.4K BTC');
  // Volatility: a day's swing is 2,000 on a 50,000 open; the year's largest day rose to 55,000 and fell to 47,500.
  await tab('BTC-PERP', 'Volatility').click();
  await expect(figure('7D')).toHaveText('4.00%');
  await expect(figure('30D')).toHaveText('4.00%');
  await expect(figure('Rise')).toHaveText('+10.00%');
  await expect(figure('Fall')).toHaveText('−5.00%');
  // Contract: the venue's hourly funding for BTC-PERP, paid by longs.
  await tab('BTC-PERP', 'Contract').click();
  await expect(figure('Funding 1h')).toHaveText('+0.0013%');
  // Who's trading: the last hour's takers, its window named; the last 24 hours read again and named for themselves.
  await tab('BTC-PERP', 'Who’s trading').click();
  await expect(asset.getByTestId('perps-whos-window')).toHaveText(windowLine('Last 1 hour', '1h'));
  await expect(figure('Aggressor differential')).toHaveText('5.25 BTC');
  await expect(figure('Bought by takers')).toHaveText('12.5 BTC');
  await expect(figure('Sold by takers')).toHaveText('7.25 BTC');
  await expect(figure('Trades')).toHaveText('40');
  await expect(asset.getByText('25 buy-initiated, 15 sell-initiated', { exact: true })).toBeVisible();
  await windowKey('Last 24 hours').click();
  await expect(asset.getByTestId('perps-whos-window')).toHaveText(windowLine('Last 24 hours', '24h'));
  await expect(figure('Aggressor differential')).toHaveText('-92.25 BTC');
  await expect(figure('Bought by takers')).toHaveText('310.5 BTC');
  await expect(figure('Trades')).toHaveText('912');

  // The desk moves to ETH-PERP from its market search: the panel follows, and no BTC figure stays on it.
  const field = page.getByTestId('perps-chart').locator('input.chart-symbol').first();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('Control+k');
  await expect(field).toBeFocused();
  await page.keyboard.type('eth');
  await page.keyboard.press('Enter');
  await expect(asset.getByRole('group', { name: 'ETH-PERP detail' })).toBeVisible();
  await expect(asset).not.toContainText('BTC');

  // Who's trading on ETH-PERP: the venue refuses the last 24 hours, and the tab says so with no figure, never a zero.
  await tab('ETH-PERP', 'Who’s trading').click();
  await windowKey('Last 24 hours').click();
  await expect(asset.getByTestId('perps-whos-refused')).toHaveText(
    'The venue’s trades couldn’t be read for this window. Nothing is shown rather than an old or guessed figure. Try again.',
  );
  await expect(asset.locator('.vol-pair')).toHaveCount(0);
  await expect(asset.getByTestId('perps-whos-window')).toHaveCount(0);
  await windowKey('Last 1 hour').click();
  await expect(asset.getByTestId('perps-whos-window')).toHaveText(windowLine('Last 1 hour', '1h'));
  await expect(figure('Aggressor differential')).toHaveText('39.5 ETH');
  await expect(figure('Bought by takers')).toHaveText('220 ETH');
  await expect(figure('Trades')).toHaveText('61');

  // ETH-PERP's own Summary, Volatility and Contract.
  await tab('ETH-PERP', 'Summary').click();
  await expect(range('24h')).toContainText('L 2,900');
  await expect(range('24h')).toContainText(/3,100(\.0+)? H/);
  await expect(range('52W')).toContainText('L 2,940');
  await expect(range('52W')).toContainText(/3,090(\.0+)? H/);
  await expect(figure('7D avg')).toHaveText('25.0K ETH');
  await expect(figure('Open interest')).toHaveText('612.3K ETH');
  await tab('ETH-PERP', 'Volatility').click();
  await expect(figure('7D')).toHaveText('3.00%');
  await expect(figure('Rise')).toHaveText('+3.00%');
  await expect(figure('Fall')).toHaveText('−2.00%');
  await tab('ETH-PERP', 'Contract').click();
  await expect(figure('Funding 1h')).toHaveText('−0.0013%');
});
