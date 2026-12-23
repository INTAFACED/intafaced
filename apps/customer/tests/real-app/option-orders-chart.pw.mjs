// World: book, restart
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { api } from './stack.mjs';
import { MINUTE, minuteStart } from './clock.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { openVenueDesk, sameDecimal, testVenue, venueForThisFile } from './venue.mjs';

// intafaced#12945: a resting paper option order on BTC shows on the perp desk's BTC chart as one line at its contract's
// strike, named by the contract (TEST, a paper contract). Chart settings → Trading's "Include option orders on
// underlying" is on by default; off removes the line, and the choice is kept with the account across a reload. The line
// only draws: nothing here places, changes or cancels an order from the chart. Every figure is TEST.
const CONTRACT = 'TESTBTC55000C/USDC';
const DESK = '/trade/futures?symbol=BTC-PERP';

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

/**
 * TEST setup, not the flow: the simulator's BTC-PERP has no trades on a fresh stack, and a market with none shows "No
 * trades in this period" instead of a chart. Ten TEST prints at the simulator's own 60,000 over the last ten minutes give
 * the chart its candles; the option line is the app's own.
 */
async function chartCandles() {
  const now = minuteStart(Date.now());
  const entries = Array.from({ length: 10 }, (_, n) => ({
    tradedAt: new Date(now - (10 - n) * MINUTE + 5_000).toISOString(),
    price: String(59_995 + (n % 3) * 5),
    amount: '0.001',
    takerSide: n % 2 === 0 ? 'buy' : 'sell',
  }));
  const seeded = await testVenue('/test/seed-prints', { symbol: 'BTC-PERP', entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
}

test('a resting paper BTC call shows on the BTC chart at its strike; the switch off removes it and a reload keeps it off', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const who = await signUp(page, 'optl');
  await verify(page, who);
  await openVenueDesk(page, who, DESK, testWalletKey());

  const me = await api(who);
  const market = (await me.get('/api/v1/markets?limit=500')).body.find((m) => m.symbol === CONTRACT);
  expect(market).toMatchObject({ option: true, paper: true, base: 'BTC', optionType: 'call' });

  // The paper call, placed under the ask from the desk's own option ticket and left resting.
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
  await page
    .getByTestId('perps-option-chain')
    .getByRole('row')
    .and(page.locator(`[data-symbol="${CONTRACT}"]`))
    .getByRole('button', { name: /^Order ticket for / })
    .click();
  const ticket = page.getByTestId('perps-option-ticket');
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('1');
  await ticket.getByLabel('Limit price', { exact: true }).fill('1200');
  await ticket.getByRole('button', { name: 'Review order', exact: true }).click();
  await ticket.getByRole('button', { name: 'Place order', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Place order', exact: true }).click();
  await expect(ticket).toContainText('Done. Your order list will update in a moment.', { timeout: 30_000 });

  await chartCandles();
  await page.goto(DESK);
  await expect(page.getByTestId('pc-host')).toBeVisible({ timeout: 30_000 });

  const lines = page.getByTestId('chart-option-line');
  await expect(lines).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => sameDecimal(await lines.getAttribute('data-price'), market.strike)).toBe(true);
  await expect(lines).toHaveText(/^BTC .+ 55,000 Call DEMO at 55,000(\.0+)?$/);

  const optionOrders = async () => {
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-chart-trading').click();
    const toggle = page.getByTestId('perps-settings-chart-optionOrders');
    await expect(toggle).toBeVisible();
    return toggle;
  };

  const toggle = await optionOrders();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Include option orders on underlying', { exact: true })).toBeVisible();
  await expect(page.getByText('There are no options here', { exact: false })).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(lines).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('pc-host')).toBeVisible({ timeout: 30_000 });
  await expect(await optionOrders()).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(lines).toHaveCount(0);
});
