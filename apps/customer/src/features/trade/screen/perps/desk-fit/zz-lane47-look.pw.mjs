import { test } from '@playwright/test';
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

const S = process.env.PERPS_FIT_SHOTS;
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
  [1024, 768],
])
  test(`look ${width}`, async ({ page }) => {
    test.setTimeout(120_000);
    const { month, fills } = tradedMonth();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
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
    await pnl.getByRole('button', { name: 'Calendar', exact: true }).click();
    await pnl.getByRole('button', { name: 'The month before', exact: true }).click();
    await pnl.getByTestId('perps-day-closed').first().waitFor({ timeout: 30000 });
    const shot = (name, on = page) => on.screenshot({ path: `${S}/look-${name}-${width}.png` });
    await shot('page');
    await shot('pnl', pnl);
    const day = (n) => pnl.locator(`[data-day="${month}-${n}"]`).getByRole('button');
    await day('08').click();
    await day('10').hover();
    await page.waitForTimeout(300);
    await shot('day');
    await shot('day-pnl', pnl);
    await shot('day-trades', page.getByTestId('perps-closed-trades'));
    for (const wide of [280, 320, 400, 520]) {
      await page.addStyleTag({ content: `[data-testid="perps-pnl"] .pdl{max-inline-size:${wide}px !important}` });
      await page.waitForTimeout(150);
      await shot('narrow' + wide, pnl);
      const over = await pnl.evaluate((box) =>
        [...box.querySelectorAll('.pdl-traded dd, .pdl-traded dt, .pdl-day-top, .pdl-day-key')]
          .filter((e) => e.scrollWidth > e.clientWidth + 0.5)
          .map((e) => e.className + ':' + e.textContent),
      );
      console.log('OVER', width, wide, JSON.stringify(over));
    }
    await page.addStyleTag({ content: `[data-testid="perps-pnl"] .pdl{max-inline-size:none !important}` });
    await day('08').focus();
    await page.keyboard.press('ArrowDown');
    await shot('focus', pnl);
    await pnl.getByText('How this is calculated').click();
    await shot('how', pnl);
    console.log('ERRORS', width, JSON.stringify([...new Set(errors)].slice(0, 6)));
  });
test('look hidden', async ({ page }) => {
  test.setTimeout(120_000);
  const width = 1440;
  const { month, fills } = tradedMonth();
  await openDesk(page, 1440, 900, () =>
    page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) => {
      const since = new URL(route.request().url()).searchParams.get('since') ?? '';
      const value = fills.filter((one) => one.filledAt >= since).reverse();
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value }),
      });
    }),
  );
  await page.getByRole('button', { name: 'Hide the account’s figures' }).first().click();
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-pnl').click();
  const pnl = page.getByTestId('perps-pnl');
  await pnl.getByRole('button', { name: 'Calendar', exact: true }).click();
  await pnl.getByRole('button', { name: 'The month before', exact: true }).click();
  await pnl.getByTestId('perps-day-closed').first().waitFor({ timeout: 30000 });
  await pnl.locator(`[data-day="${month}-08"]`).getByRole('button').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${S}/look-hidden-${width}.png` });
});
test('look phone', async ({ page }) => {
  test.setTimeout(120_000);
  const { fills } = tradedMonth();
  await openDesk(page, 390, 844, () =>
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
  await page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Positions', exact: true }).click();
  await page.getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByRole('button', { name: 'The month before', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${S}/look-phone.png` });
});
