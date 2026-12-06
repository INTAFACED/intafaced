// World: book, restart
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { api } from './stack.mjs';
import { MINUTE, minuteStart } from './clock.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { openVenueDesk, sameDecimal, testVenue, venueForThisFile } from './venue.mjs';

// intafaced#13806, the desk half: on the perp desk's Options layout a person buys one paper call from the chain; it fills
// at the contract's TEST ask, shows in Positions marked Paper and on the underlying's chart (C96 "Include option positions
// on underlying", on by default), and the ticket's paper buying power falls by its cost. Then they sell it at the TEST
// bid and the buying power comes back less the spread, which is the position's P&L. At computer and at phone size, each
// on a fresh TEST account. Paper only: svc-trade's paper options book, never the ledger or a real balance.
//
// The figures are the stack's own (tooling/scripts/seed-options-test-listing.mjs and tooling/profiles/test-owner-values/
// trade.json): TESTBTC65000C/USDC, contract size 1, bid 1,830 and ask 1,890 TEST; a TEST paper starting amount of
// 100,000 USDC. One call bought at the ask costs 1,890, leaving 98,110; sold at the bid it returns 1,830, so 99,940.
const CONTRACT = 'TESTBTC65000C/USDC';
const DESK = '/trade/futures?symbol=BTC-PERP';
const COMPUTER = { width: 1600, height: 1000 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

/**
 * TEST setup, not the flow: the simulator's BTC-PERP has no trades on a fresh stack, and a market with none draws no
 * chart. Ten TEST prints at the simulator's own 60,000 give it candles, as option-orders-chart.pw.mjs does.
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

/** The paper options balance as svc-trade answers it to the person (`options.paperAccount`). */
async function paperAccount(who) {
  const res = await (await api(who)).get('/api/trade/trpc/options.paperAccount');
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

async function buyAndSell(page, who, size, testInfo) {
  const phone = size === PHONE;
  const part = async (name) => {
    if (phone) await page.getByTestId('perps-phone-tabs').getByRole('button', { name, exact: true }).click();
  };
  const ticket = page.getByTestId('perps-option-ticket');
  const chain = page.getByTestId('perps-option-chain');
  const kv = (label) =>
    ticket
      .getByTestId('perps-option-buying-power')
      .locator('[data-slot="key-value-row"]')
      .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
      .locator('dd');
  const openTicket = async () => {
    await part('Options');
    await chain
      .getByRole('row')
      .and(page.locator(`[data-symbol="${CONTRACT}"]`))
      .getByRole('button', { name: /^Order ticket for / })
      .click();
    await expect(ticket).toBeVisible();
  };
  const place = async () => {
    await ticket.getByRole('button', { name: 'Review order', exact: true }).click();
    await ticket.getByRole('button', { name: 'Place order', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Place order', exact: true }).click();
    await expect(ticket).toContainText('Done. Your order list will update in a moment.', { timeout: 30_000 });
  };

  // The ticket opens on Buy at the ask, one contract, and says what it does to the paper buying power.
  await openTicket();
  await expect(ticket.getByLabel('Size in contracts', { exact: true })).toHaveValue('1');
  await expect.poll(async () => sameDecimal(await ticket.getByLabel('Limit price', { exact: true }).inputValue(), '1890')).toBe(true);
  await expect(kv('Paper buying power')).toHaveText(/^100,000(\.0+)? USDC TEST$/, { timeout: 30_000 });
  await expect(kv('This order uses')).toHaveText(/^1,890(\.0+)? USDC TEST$/);
  await expect(kv('Buying power after')).toHaveText(/^98,110(\.0+)? USDC TEST$/);
  await expect(kv('Total cost')).toHaveText(/^1,890(\.0+)? USDC TEST$/);
  await place();
  await expect.poll(async () => (await paperAccount(who)).buyingPower, { timeout: 30_000 }).toMatch(/^98110(\.0+)?$/);

  // Buying power fell by its cost: the ticket says so with the next contract typed.
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('1');
  await expect(kv('Paper buying power')).toHaveText(/^98,110(\.0+)? USDC TEST$/, { timeout: 30_000 });
  await ticket.getByRole('button', { name: 'Close the option ticket', exact: true }).click();

  // Positions lists it, marked Paper, at the ask it was bought at.
  await part('Positions');
  const held = page.getByTestId('perps-paper-option-positions');
  await expect(held).toBeVisible({ timeout: 30_000 });
  await expect(held).toContainText('Paper');
  await expect(held).toContainText('65,000 Call');
  await expect(held).toContainText(/1,890(\.0+)? TEST/);
  await testInfo.attach(`paper-option-positions-${phone ? 'phone' : 'computer'}`, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });

  // The underlying's chart draws it at its strike (the chart shows the contract picked until it goes back to the market).
  await part('Chart');
  const back = page.getByRole('button', { name: 'Back to the market chart', exact: true });
  if (await back.isVisible()) await back.click();
  await expect(page.getByTestId('pc-host')).toBeVisible({ timeout: 30_000 });
  const line = page.getByTestId('chart-option-position');
  await expect(line).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => sameDecimal(await line.getAttribute('data-price'), '65000')).toBe(true);
  await expect(line).toHaveText(/^BTC .+ 65,000 Call ×1 TEST held, at 65,000(\.0+)?$/);

  // Sold at the bid: the position closes and the buying power comes back with its P&L, 1,830 − 1,890 = −60.
  await openTicket();
  await ticket.getByRole('group', { name: 'Buy or sell', exact: true }).getByRole('button', { name: 'Sell', exact: true }).click();
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('1');
  await expect.poll(async () => sameDecimal(await ticket.getByLabel('Limit price', { exact: true }).inputValue(), '1830')).toBe(true);
  await place();
  await expect.poll(async () => (await paperAccount(who)).buyingPower, { timeout: 30_000 }).toMatch(/^99940(\.0+)?$/);
  await ticket.getByRole('group', { name: 'Buy or sell', exact: true }).getByRole('button', { name: 'Buy', exact: true }).click();
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('1');
  await expect(kv('Paper buying power')).toHaveText(/^99,940(\.0+)? USDC TEST$/, { timeout: 30_000 });
  await ticket.getByRole('button', { name: 'Close the option ticket', exact: true }).click();
  await part('Positions');
  await expect(page.getByTestId('perps-paper-option-positions')).toHaveCount(0, { timeout: 30_000 });
}

for (const [name, size] of [
  ['computer', COMPUTER],
  ['phone', PHONE],
]) {
  test(`at ${name} size: a paper call bought from the desk's chain shows in Positions and on the chart, and buying power follows it (#13806)`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000);
    await page.setViewportSize(COMPUTER);
    const who = await signUp(page, 'popd');
    await verify(page, who);
    await chartCandles();
    await openVenueDesk(page, who, DESK, testWalletKey());
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
    await expect(page.getByTestId('perps-option-chain')).toBeVisible({ timeout: 30_000 });
    if (size === PHONE) {
      await page.setViewportSize(PHONE);
      await expect(page.getByTestId('perps-phone-tabs')).toBeVisible({ timeout: 30_000 });
    }
    await buyAndSell(page, who, size, testInfo);
  });
}
