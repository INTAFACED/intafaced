// World: book, restart
import { test, expect } from './journey.mjs';
import { wallet, nextVenue } from './next-venue.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { setVenueRouting } from './venue-routing.mjs';
import { toUnits } from './stack.mjs';

const run = nextVenue('halt');
const wait = { timeout: 30000 };
const symbol = 'BTC-USDC';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
// Catches an old confirmation bypassing a halt, or the same halt blocking a cancel that should release the dollars.
test('J-cex-spot-02 #8 an exchange or operator halt names who stopped the order and leaves earlier bids cancellable', async ({
  page,
  founders,
}) => {
  test.setTimeout(340000);
  page.setDefaultTimeout(30000);
  const { owner, privateKey } = await wallet('BTC-PERP');
  const read = async (path) => (await venueRecord(owner, path)).value;
  const orders = () => read('/open-orders');
  const dollars = async () => (await read('/balances')).find((b) => b.asset === 'USDC');
  const free = await dollars();
  await openToTrade(page, run.read().listed, privateKey, 15000);
  await page.goto('/trade');
  await expectFront(page, 'next');
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const markets = async () => {
    await tab('Markets').click();
    await page
      .getByRole('listbox', { name: 'Markets' })
      .getByRole('option', { name: /\bBTC\b/ })
      .click();
  };
  const hold = button(page, /^Hold to buy .*BTC/i);
  const review = async (price) => {
    await markets();
    await button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy').click();
    await tab('At a price').click();
    await page.getByRole('textbox', { name: /^At or below/ }).fill(price);
    await page.getByRole('textbox', { name: /^You pay/ }).fill('200');
    const allow = button(page, /^Allow trading\b/);
    const check = button(page, /^Review\b/);
    await expect(allow.or(check)).toBeEnabled(wait);
    if (await allow.isVisible()) {
      await allow.click();
      await expect(allow).toBeHidden(wait);
    }
    await expect(check).toBeEnabled(wait);
    await check.click();
    await expect(hold).toBeEnabled(wait);
  };
  const ops = founders.ops();
  const set = async (byExchange, halted) => {
    if (byExchange) {
      const status = halted ? 'halted' : 'trading';
      expect((await testVenue('/test/market-status', { symbol, status })).status).toBe(200);
      await expect.poll(async () => (await read('/markets')).find((m) => m.symbol === symbol)?.status, wait).toBe(status);
    } else await setVenueRouting(ops, symbol, halted ? 'stop' : 'show', 'LOCAL TEST halt and resume the BTC spot market');
  };
  const calls = doorCalls(page);
  for (const byExchange of [true, false]) {
    // The second scenario starts after the exchange resumes trading. Read the market afresh on this tab.
    if (!byExchange) {
      await page.goto('/trade');
      await expectFront(page, 'next');
    }
    await review('54000');
    await hold.click({ delay: 1200 });
    await expect.poll(orders, wait).toHaveLength(1);
    const [order] = await orders();
    expect(order).toMatchObject({ symbol, status: 'open', side: 'buy' });
    expect(toUnits(order.price)).toBe(toUnits('54000'));
    const held = await dollars();
    expect(toUnits(held.locked)).toBeGreaterThan(0n);
    await tab('Home').click();
    await review('53000');
    const sent = calls.of('submit').length;
    const count = (await read('/order-history')).length;
    try {
      await set(byExchange, true);
      await hold.click({ delay: 1200 });
      const reason = byExchange ? /halted (by|on) (the exchange|TEST)/i : /takes no orders through INTAFACED|INTAFACED stopped routing/i;
      await expect(page.getByText(reason).first()).toBeVisible(wait);
      expect(calls.of('submit').length).toBe(sent);
      const open = await orders();
      open.push({ ...order, price: '53000' });
      expect(open).toEqual([order]);
      expect(await dollars()).toEqual(held);
      await tab('Home').click();
      await markets();
      await button(page, /^Buy 0\.\d+.*54,000/).click();
      await button(page, /^Cancel this order/).click();
      await button(page, /^Hold to cancel the order/i).click({ delay: 1200 });
      await expect.poll(orders, wait).toEqual([]);
      await expect.poll(dollars, wait).toEqual(free);
      const history = await read('/order-history');
      expect(history).toHaveLength(count);
      expect(history.find((h) => h.order.venueOrderId === order.venueOrderId).order.status).toBe('canceled');
    } finally {
      await set(byExchange, false);
    }
    await tab('Home').click();
  }
});
