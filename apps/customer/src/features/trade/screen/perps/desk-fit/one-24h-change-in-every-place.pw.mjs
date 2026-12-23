import { connectDeskWallet, openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const NONE = Object.fromEntries(['high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((name) => [name, null]));
const LAST_AND_MARK_APART = {
  'BTC-PERP': {
    symbol: 'BTC-PERP',
    ...NONE,
    last: '61000',
    mark: '59990',
    open: '63803',
    change: '-2803',
    changePct: '-0.0439',
    quoteVolume: '2845123456.7',
  },
  'ETH-PERP': {
    symbol: 'ETH-PERP',
    ...NONE,
    last: '2990',
    mark: '3000',
    open: '2887.65',
    change: '102.35',
    changePct: '0.0354',
    quoteVolume: '912345678.9',
  },
};
const BY_THE_MARK = '−5.98%';
/** A stock that is 14.29% up on the day and 1.96% down since New York closed. */
const STOCK = 'XSTK-PERP';
const SINCE_THE_CLOSE = {
  symbol: STOCK,
  ...NONE,
  last: null,
  mark: '100',
  open: '87.5',
  change: '12.5',
  changePct: '0.142857',
  quoteVolume: '123456',
  sinceClose: { at: '2026-11-24T21:00:00.000Z', price: '102' },
};
const move = /[+−-]\d+\.\d+%/;
const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/one-change-${name}.png` });
};

// Catches: one place of the desk taking the day's move from the last trade and another from the mark, so one market shows two 24-hour changes; every place type-checks and passes its own test with either figure.
test('desk at 1440x900: the strip, the market list, a chart’s head, the scanner and Ctrl K give one 24-hour change for one market', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page);
    await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) =>
      route.fulfill({ json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: LAST_AND_MARK_APART } }),
    );
  });
  const layouts = page.getByTestId('perps-layouts');
  await expect(page.getByTestId('perps-strip-change')).toHaveText(move);
  await expect(page.getByTestId('perps-strip-change'), 'the strip').toContainText(BY_THE_MARK);
  const listed = page.getByTestId('venue-contract-list').first();
  await expect(
    listed.locator('button, tr, [role="row"]').filter({ hasText: 'BTC' }).filter({ hasText: move }).first(),
    'the market list',
  ).toContainText(BY_THE_MARK);
  await shot(page, 'summit');

  await layouts.getByRole('button', { name: 'Two charts', exact: true }).click();
  await expect(page.getByTestId('perps-chart-change').filter({ hasText: '−' }).first(), 'the chart’s head').toContainText(BY_THE_MARK);
  await shot(page, 'two-charts');

  await layouts.getByRole('button', { name: 'Scanner', exact: true }).click();
  const scanner = page.getByTestId('perps-scan');
  await scanner.getByRole('button', { name: 'Every market', exact: true }).click();
  await expect(scanner.getByRole('row').filter({ hasText: 'BTC' }).first(), 'the scanner').toContainText(BY_THE_MARK);
  await shot(page, 'scanner');

  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill('btc');
  await expect(page.locator('.finder-card__move'), 'Ctrl K').toContainText(/▼.*5\.98%/);
  await shot(page, 'ctrl-k');
});

// Catches: a stock's change since New York's close in one place of the desk and its day's change in another, or one of them under the other's name; both are only percentages, so nothing else notices.
test('desk at 1710x980: a stock’s change counts from New York’s last close and says so in every place, and while that price isn’t known no place shows the day’s change', async ({
  page,
}) => {
  let stock = SINCE_THE_CLOSE;
  await openDesk(page, 1710, 980, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page, { more: true });
    await page.route(/\/api\/v1\/venue\/market-states(\?|$)/, (route) => {
      const { json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
      const like = json.value.markets.find((m) => m.symbol === 'ETH-PERP');
      json.value.markets.push({ ...like, symbol: STOCK, baseAsset: 'XSTK' });
      return route.fulfill({ json });
    });
    await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) =>
      route.fulfill({
        json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: { ...LAST_AND_MARK_APART, [STOCK]: stock } },
      }),
    );
  });
  const listed = page.getByTestId('venue-contract-list').first().locator(`tr[data-symbol="${STOCK}"]`);
  const strip = page.getByTestId('perps-strip').locator('[data-figure="change"]');
  const head = page.getByTestId('perps-chart-change').first();
  const scanned = page.getByTestId('perps-scan').locator(`tr[data-symbol="${STOCK}"]`);
  const places = async (say) => {
    await say(listed, 'the market list');
    await say(strip, 'the strip');
    await say(head, 'the chart’s head');
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    await page.getByTestId('perps-scan').getByRole('button', { name: 'Every market', exact: true }).click();
    await say(scanned, 'the scanner');
    await page.keyboard.press('Control+k');
    await page.locator('.finder-dialog input[name=global-search]').fill('xstk');
    await say(page.locator('.finder-card__move'), 'Ctrl K');
    await page.keyboard.press('Escape');
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Summit', exact: true }).click();
  };
  await listed.click();
  await places(async (place, name) => {
    await expect(place, name).toContainText(/1\.96%/);
    await expect(place, name).toContainText('vs Tue 16:00');
    await expect(place, name).not.toContainText(/14\.29|24h/);
  });
  await expect(page.getByTestId('venue-contract-list').first().locator('tr[data-symbol="BTC-PERP"]')).not.toContainText('vs');

  stock = { ...SINCE_THE_CLOSE, sinceClose: { ...SINCE_THE_CLOSE.sinceClose, price: null } };
  await page.reload();
  await connectDeskWallet(page);
  await expect(listed).toContainText('—');
  await expect(listed).toContainText('vs Tue 16:00');
  await expect(page.locator('body')).not.toContainText('14.29');
});
