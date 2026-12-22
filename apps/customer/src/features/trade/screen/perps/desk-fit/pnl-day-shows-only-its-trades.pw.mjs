import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

function tradedMonth() {
  const now = new Date(DEMO_NOW);
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const at = (day, time) => `${month}-${day}T${time}:00.000Z`;
  const fill = (symbol, side, amount, positionBefore, filledAt, realisedPnl = null) => ({
    fillId: `test-fill-${symbol}-${filledAt}`,
    venueClientOrderId: null,
    symbol,
    side,
    price: symbol === 'BTC-PERP' ? '60000' : '3000',
    amount,
    role: 'taker',
    venueFee: '0.3',
    builderFee: '0.1',
    feeAsset: 'USDC',
    realisedPnl,
    filledAt,
    positionBefore,
  });
  const fills = [
    fill('BTC-PERP', 'buy', '0.01', '0', at('08', '09:00')),
    fill('BTC-PERP', 'sell', '0.01', '0.01', at('08', '10:00'), '10'),
    fill('ETH-PERP', 'buy', '0.3', '0', at('08', '11:00')),
    fill('ETH-PERP', 'sell', '0.3', '0.3', at('08', '12:00'), '-5'),
    fill('ETH-PERP', 'buy', '0.3', '0', at('09', '10:00')),
    fill('ETH-PERP', 'sell', '0.1', '0.3', at('09', '22:00'), '1'),
    fill('ETH-PERP', 'sell', '0.1', '0.2', at('09', '23:59'), '1'),
    fill('ETH-PERP', 'sell', '0.1', '0.1', at('10', '00:05'), '1'),
    fill('BTC-PERP', 'buy', '0.01', '0', at('11', '08:00')),
    fill('BTC-PERP', 'sell', '0.02', '0.01', at('11', '12:00'), '-3'),
    fill('BTC-PERP', 'buy', '0.01', '-0.01', at('12', '09:00'), '7'),
  ];
  return { month, at, fills };
}

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: a day in the P&L calendar opening on other days' trades, or a trade closed over midnight counted on the day it was only part closed; types and unit tests never press a day across two widgets.
  test(`desk at ${width}x${height}: a day in the P&L calendar opens on exactly the trades closed that day, and one key goes back`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const { month, at, fills } = tradedMonth();
    await openDesk(page, width, height, () =>
      page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) => {
        const since = new URL(route.request().url()).searchParams.get('since') ?? '';
        const value = fills.filter((one) => one.filledAt >= since).reverse();
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value }),
        });
      }),
    );
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-pnl').click();
    const pnl = page.getByTestId('perps-pnl');
    const trades = page.getByTestId('perps-closed-trades');
    const day = (n) => pnl.locator(`[data-day="${month}-${n}"]`).getByRole('button');
    const closedAt = (where) => where.getByTestId('perps-closed-trade').evaluateAll((all) => all.map((one) => one.dataset.closedAt).sort());
    const every = [at('08', '10:00'), at('08', '12:00'), at('10', '00:05'), at('11', '12:00'), at('12', '09:00')];
    const shot = (name) =>
      process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png` }) : null;

    await pnl.getByRole('button', { name: 'Calendar', exact: true }).click();
    await pnl.getByRole('button', { name: 'The month before', exact: true }).click();
    const figures = pnl.getByTestId('perps-traded').locator('dd');
    await expect(figures).toHaveText(['+7.60 USDC', '60% of 5', '+1.52 USDC', '1.81'], { timeout: 30_000 });
    await expect(day('08')).toHaveAccessibleName(/^8 .+, 2 trades closed: \+3\.40 USDC$/);
    await expect(day('09')).not.toHaveAccessibleName(/closed/);
    await expect.poll(() => closedAt(trades)).toEqual(every);
    await shot('traded');

    await day('08').click();
    await expect(trades.getByTestId('perps-day-shown')).toContainText(/^Closed on 8 .+, UTC: 2 trades/);
    await expect.poll(() => closedAt(trades)).toEqual([at('08', '10:00'), at('08', '12:00')]);
    await shot('traded-day');
    await trades.getByRole('button', { name: 'Show all trades' }).click();
    await expect.poll(() => closedAt(trades)).toEqual(every);

    await day('08').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(day('10')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => closedAt(trades)).toEqual([at('10', '00:05')]);
    await expect(trades.locator('[data-cell="net"]')).toHaveText('+1.40 USDC');

    await trades.getByRole('button', { name: 'Panel menu' }).click();
    await page.getByTestId('perps-closed-trades-remove').click();
    await expect(trades).toHaveCount(0);
    await day('11').click();
    await expect.poll(() => closedAt(pnl)).toEqual([at('11', '12:00')]);
    const back = pnl.getByRole('button', { name: 'Back to the calendar' });
    await expect(back).toBeFocused();
    await shot('traded-day-inside');
    await page.keyboard.press('Enter');
    await expect(day('11')).toBeFocused();
    await expect(pnl.getByTestId('perps-closed-trade')).toHaveCount(0);
  });
