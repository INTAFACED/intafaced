import { openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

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
