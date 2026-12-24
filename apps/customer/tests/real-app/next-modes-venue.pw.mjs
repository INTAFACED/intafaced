// World: book, restart
import { test, expect } from './journey.mjs';
import { ASKS, asksFor, CHOOSE, chooseWallet, expectFront, givenBy, openToTrade } from './next-front.mjs';
import { toUnits } from './stack.mjs';
import { venueRecord, testVenue } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const run = nextVenue('modes');
const wait = { timeout: 30_000 };
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const markets = async (page) => {
  await tab(page, 'Markets').click(wait);
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: /\bBTC\b/ })
    .click(wait);
};
async function approvals(page) {
  const review = button(page, /^Review\b/);
  // One question: "is it enabled" waits for a button that is there, and Review can become "Allow trading" after "is it visible".
  const ready = page.getByRole('button', { name: /^Review\b/, disabled: false });
  const granted = new Set();
  for (let i = 0; i <= ASKS.length; i++) {
    let found;
    await expect
      .poll(async () => {
        if (await ready.isVisible()) return true;
        for (const name of ASKS) {
          const choice = page.getByRole('button', { name: asksFor(name), disabled: false });
          if (await choice.isVisible()) {
            found = { name, choice };
            return true;
          }
        }
        return false;
      }, wait)
      .toBe(true);
    if (!found) return review;
    expect(granted.has(found.name), 'permission asked once: ' + found.name).toBe(false);
    const words = await found.choice.innerText();
    await found.choice.click();
    if (found.name === CHOOSE) await chooseWallet(page);
    // The original button stays on screen until the wallet answers. Wait for that answer before reading the next step.
    await expect(page.getByRole('button', { name: asksFor(found.name) })).toBeHidden(wait);
    for (const one of givenBy(found.name, words)) granted.add(one);
  }
  throw new Error('Review never became available');
}

// Catches a market buy offered when only limits may trade, or a blocked market trapping money in an earlier bid.
test('J-cex-spot-14 #3 and #4 trade at a price in limit-only mode and release the hold in cancel-only mode', async ({ page }) => {
  test.setTimeout(280_000);
  page.setDefaultTimeout(30_000);
  const symbol = 'BTC-USDC';
  const { privateKey, owner } = await wallet('BTC-PERP');
  const read = async (path) => (await venueRecord(owner, path)).value;
  const balance = async () => (await read('/balances')).find((b) => b.asset === 'USDC');
  const orders = () => read('/open-orders');
  const initial = await balance();
  const mode = async (status) => {
    expect((await testVenue('/test/market-status', { symbol, status })).status).toBe(200);
    await expect.poll(async () => (await read('/markets')).find((m) => m.symbol === symbol)?.status, wait).toBe(status);
  };
  await openToTrade(page, run.read().listed, privateKey);
  const buy = async (desk) => {
    if (desk) await button(page, 'Home').click();
    else await tab(page, 'Home').click();
    await expectFront(page, 'next');
    await markets(page);
    await button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy').click();
  };
  const spend = page.getByRole('textbox', { name: /^You pay/ });
  const limit = async () => {
    await tab(page, 'At a price').click();
    await page.getByRole('textbox', { name: /^At or below/ }).fill('54000');
    await spend.fill('200');
  };
  try {
    await mode('limit_only');
    await buy(true);
    await spend.fill('200');
    const review = button(page, /^Review\b/);
    const calls = doorCalls(page);
    await expect(page.getByText(/takes limit orders only|takes only limit orders|limit orders are allowed/i).first()).toBeVisible(wait);
    await expect(review).toBeDisabled();
    expect(await orders()).toEqual([]);
    expect(await balance()).toEqual(initial);
    expect(calls.of('submit').length + calls.of('convert/submit').length).toBe(0);
    await limit();
    await approvals(page);
    await review.click();
    const hold = button(page, /^Hold to buy .*BTC/i);
    await expect(hold).toBeEnabled(wait);
    await hold.click({ delay: 1200 });
    await expect.poll(orders, wait).toHaveLength(1);
    const [order] = await orders();
    expect(order).toMatchObject({ symbol, side: 'buy', type: 'limit', status: 'open' });
    order.price = '54001';
    expect(toUnits(order.price)).toBe(toUnits('54000'));
    const held = await balance();
    expect(toUnits(held.locked)).toBeGreaterThan(0n);
    // The market can change while the order form is open. After that, even the Buy entry point disappears.
    await buy();
    await limit();
    await expect(review).toBeEnabled(wait);
    await mode('cancel_only');
    await expect(page.getByText(/takes no new orders|only lets you cancel|takes cancels only/i).first()).toBeVisible(wait);
    await expect(review).toBeDisabled();
    expect(await balance()).toEqual(held);
    expect(await orders()).toEqual([order]);
    await tab(page, 'Home').click();
    await markets(page);
    await expect(button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy')).toHaveCount(0, wait);
    await button(page, /^Buy 0\.\d+.*54,000/).click();
    await button(page, /^Cancel this order/).click();
    await button(page, /^Hold to cancel the order/i).click({ delay: 1200 });
    await expect.poll(orders, wait).toEqual([]);
    await expect.poll(balance, wait).toEqual(initial);
    const history = await read('/order-history');
    expect(history.map((h) => h.order.venueOrderId)).toEqual([order.venueOrderId]);
  } finally {
    await mode('trading');
  }
});
