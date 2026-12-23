import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeLiveVenue, venueSays } from '../testing/live-venue.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const OPENING = { 'BTC-PERP': '59990', 'ETH-PERP': '3000', 'XSTK-PERP': '100' };
const MARKETS = /\/api\/v1\/venue\/markets(\?|$)/;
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
      await page.waitForFunction((drawn) => window.__frames.some((one) => one.strip === drawn), Number(price));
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
