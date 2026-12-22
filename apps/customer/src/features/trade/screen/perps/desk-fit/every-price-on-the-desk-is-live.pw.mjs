import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, openTradeDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeLiveVenue, venueSays } from '../testing/live-venue.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const OPENING = { 'BTC-PERP': '59990', 'ETH-PERP': '3000', 'XSTK-PERP': '100' };
const MARKETS = /\/api\/v1\/venue\/markets(\?|$)/;
const STEP_MS = { '1m': 60_000, '1d': 86_400_000 };
const panel = (id, type, [x, y, w, h], settings = {}) => ({ id, type, settings, grid: { x, y, w, h } });
const DESK = {
  layouts: [],
  active: null,
  deleted: [],
  perps: {
    active: 'prices',
    layouts: [
      {
        id: 'prices',
        name: 'Prices',
        savedAt: '2026-12-01T00:00:00.000Z',
        desk: {
          v: 2,
          columns: 24,
          panels: [
            panel('chart', 'chart', [0, 0, 11, 14]),
            panel('positions', 'positions', [0, 14, 11, 10]),
            panel('markets', 'watchlist', [11, 0, 7, 12]),
            panel('asset', 'asset', [11, 12, 7, 12]),
            panel('order', 'order-entry', [18, 0, 6, 24], { summitCustom: true, summitGrid: true, summitPlan: 1 }),
          ],
        },
      },
    ],
  },
};
const held = (symbol) =>
  demoAnswer('http://demo/api/v1/venue/positions', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value.find(
    (one) => one.symbol === symbol,
  );
const resultAt = (symbol, mark) => {
  const { side, size, markPrice, unrealisedPnl } = held(symbol);
  return Number(unrealisedPnl) + (side === 'long' ? 1 : -1) * (mark - Number(markPrice)) * Number(size);
};
const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` }) : undefined;

const routeCandles = (page) =>
  page.route(/\/api\/v1\/venue\/(chart-)?candles\?/, (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const step = STEP_MS[asked.get('interval')];
    if (step === undefined) return route.fallback();
    const newest = Math.floor(DEMO_NOW / step) * step;
    const row = (_, back) => ({
      openAt: new Date(newest - back * step).toISOString(),
      openPrice: '58800',
      highPrice: '58900',
      lowPrice: '58700',
      closePrice: '58814.5',
      baseVolume: '2',
    });
    const value = asked.has('before') ? [] : Array.from({ length: Number(asked.get('limit')) }, row).reverse();
    return route.fulfill({
      json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), reportedAt: null, test: true, depth: 720, value },
    });
  });

const watchFrames = (page, symbol) =>
  page.evaluate((market) => {
    const at = {
      strip: '[data-testid="perps-strip-mark"]',
      asset: '[data-testid="perps-asset"] .scan-price',
      watchlist: `[data-testid="perps-watchlist"] tr[data-symbol="${market}"] [data-slot="price"]`,
      position: `[data-testid="venue-positions"] tr[data-symbol="${market}"] [data-cell="mark"]`,
    };
    const frames = (window.__frames = []);
    const priceIn = (css) => Number(document.querySelector(css)?.textContent.replaceAll(',', '') ?? NaN);
    const read = () => {
      frames.push(Object.fromEntries(Object.entries(at).map(([part, css]) => [part, priceIn(css)])));
      requestAnimationFrame(read);
    };
    read();
  }, symbol);

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
]) {
  // Catches: rows a price behind the strip, a position's result left at an older mark, a stopped price that reads as now, or a desk that needs a reload to catch up; each part alone passes every type and test.
  test(`desk at ${width}x${height}: one live price per market in every part and frame, old when the venue stops, live again by itself`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await openDesk(page, width, height, async () => {
      await routeDeskSettings(page, 'trade.desk.layouts', DESK);
      await publishLiveFigures(page);
      await routeLiveVenue(page, OPENING);
    });
    const strip = page.getByTestId('perps-strip-mark');
    const row = page.getByTestId('perps-watchlist').locator('tr[data-symbol="BTC-PERP"]');
    const position = (symbol, cell) => page.getByTestId('venue-positions').locator(`tr[data-symbol="${symbol}"] [data-cell="${cell}"]`);
    await expect(strip).toHaveText(/^59,990/);
    await expect(row).toContainText('59,990');
    await expect(position('BTC-PERP', 'mark')).toHaveText(/^59,990/);
    await watchFrames(page, 'BTC-PERP');
    for (const price of ['60001.5', '60012.5', '59980.5', '60123.5']) {
      await venueSays(page, { 'BTC-PERP': price, 'ETH-PERP': '2950' });
      await expect(strip).toHaveAttribute('data-value', price);
    }
    const frames = await page.evaluate(() => window.__frames);
    expect(new Set(frames.map((one) => one.strip)).size).toBe(5);
    expect(frames.filter((one) => new Set(Object.values(one)).size !== 1)).toEqual([]);
    for (const [symbol, mark, result] of [
      ['BTC-PERP', 60123.5, position('BTC-PERP', 'unrealised')],
      ['BTC-PERP', 60123.5, page.getByTestId('exit-line-entry').locator('.at-mark')],
      ['ETH-PERP', 2950, position('ETH-PERP', 'unrealised')],
    ]) {
      const drawn = await result.textContent();
      const said = Number(drawn.replace('−', '-').replace(/[^\d.-]/g, ''));
      expect(Math.abs(said - resultAt(symbol, mark)), `${symbol} ${drawn}`).toBeLessThan(0.02);
    }
    await shot(page, `live-${width}`);

    const refuse = (route) => route.fulfill({ status: 503, json: { code: 'venue.unavailable', message: 'The venue is not answering.' } });
    await page.route(MARKETS, refuse);
    await page.evaluate(() => window.__venue.fall());
    await expect(page.getByTestId('perps-watchlist-old')).toBeVisible({ timeout: 40_000 });
    await expect(strip).toHaveAttribute('data-value', '60123.5');
    await expect(row).toContainText('60,123.5');
    await shot(page, `stopped-${width}`);

    await page.unroute(MARKETS, refuse);
    await page.evaluate(() => window.__venue.rise({ 'BTC-PERP': '60500' }));
    await expect(strip).toHaveAttribute('data-value', '60500', { timeout: 40_000 });
    await expect(row).toContainText('60,500');
    await expect(page.getByTestId('perps-watchlist-old')).toHaveCount(0);
  });
}

// Catches: a typed interval that needs the mouse, opens a candle at the wrong time, is lost with the layout, or takes a length no candle can fill; the builder's own test sees none of the menu.
test('desk at 1440x900: a trader types 7m and 1M into the interval menu by keyboard, gets those candles, and finds 1M again', async ({
  page,
}) => {
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log('DBG console', m.type(), m.text().slice(0, 1500)));
  page.on('pageerror', (e) => console.log('DBG pageerror', String(e.stack ?? e).slice(0, 2500)));
  page.on('crash', () => console.log('DBG crash'));
  page.on('framenavigated', (f) => f === page.mainFrame() && console.log('DBG nav', f.url()));
  test.setTimeout(150_000);
  await openTradeDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page, 'trade.desk.layouts');
    await routeCandles(page);
  });
  const chart = page.getByTestId('perps-chart');
  const key = chart.getByTestId('perps-chart-interval');
  const host = chart.getByTestId('pc-host');
  const openings = async () => [Number(await host.getAttribute('data-first')), Number(await host.getAttribute('data-last'))];
  const typed = async (text) => {
    await key.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('perps-chart-interval-own')).toBeVisible();
    const act = () => page.evaluate(() => { const a = document.activeElement; const o = document.querySelector('[data-testid="perps-chart-interval-own"]'); return JSON.stringify({ a: a?.outerHTML.slice(0, 200), own: o?.outerHTML.slice(0, 300), pop: document.querySelector('[data-testid="perps-chart-own-interval"]')?.outerHTML.slice(0, 200) ?? null }); });
    console.log('DBG', text, 'open', await act());
    await page.keyboard.press('End');
    console.log('DBG', text, 'end', await act());
    await page.keyboard.press('Enter');
    console.log('DBG', text, 'enter', await act());
    await new Promise((done) => setTimeout(done, 700));
    console.log('DBG', text, 'later', await act());
    const box = page.getByTestId('perps-chart-own-interval').getByRole('textbox');
    await expect(box).toBeFocused();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await typed('25h');
  const own = page.getByTestId('perps-chart-own-interval');
  await expect(own).toContainText('Type up to 240m, 24h, 90d, 52w or 12M.');
  await shot(page, 'own-interval-1440');
  await page.keyboard.press('Escape');
  await expect(own).toHaveCount(0);

  await typed('7m');
  await expect(own).toHaveCount(0);
  await expect(key).toContainText('7m');
  await expect(key).toBeFocused();
  await expect
    .poll(async () => (await openings()).map((at) => (at > 0 ? (at % 86_400_000) % (7 * STEP_MS['1m']) : 'none')))
    .toEqual([0, 0]);

  const kept = page.waitForRequest((asked) => asked.url().includes('preferences.set') && (asked.postData() ?? '').includes('"1M"'));
  await typed('1mo');
  await expect(key).toContainText('1M');
  await expect.poll(async () => new Date((await openings())[1]).toISOString().slice(8)).toBe('01T00:00:00.000Z');
  await kept;
  await page.reload();
  await expect(key).toContainText('1M', { timeout: 30_000 });
});
