// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { fillTicket, numbersIn, openToTrade, ordersShown, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('boxes');
const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
const market = 'ETH-PERP';
const entry = '2900';
const stop = '2800';
const size = '0.2';
async function place(action, prices) {
  const { sends, words } = await review(action);
  expect(sends, words).toBe(true);
  for (const p of prices) expect(numbersIn(words).map(toUnits), words).toContain(toUnits(p));
  await send(action);
}

// Catches losing the only way to cancel an order, or forgetting its market, when rebuilding a desk with money already committed.
test('J-charts-desk-24 #3 the Order box can go and come back without changing the market, order or attached stop', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  await fillTicket(page, { market, side: 'long', size, price: entry, stop });
  const ticket = page.getByRole('form', { name: 'Order for ' + market });
  const orders = async () => (await venueRecord(owner, '/open-orders')).value;
  await place(theTrade(page), [entry, stop, size]);
  await expect.poll(orders, wait).toHaveLength(2);
  const before = await orders();
  const bid = before.find((o) => !o.trigger);
  const guard = before.find((o) => o.trigger);
  expect(bid).toMatchObject({ side: 'buy', symbol: market, status: 'open' });
  expect(toUnits(bid.remaining)).toBe(toUnits(size));
  expect(toUnits(bid.price)).toBe(toUnits(entry));
  expect(guard).toMatchObject({
    side: 'sell',
    symbol: market,
    waitsForEntry: true,
    reduceOnly: true,
    trigger: { role: 'stop_loss', source: 'mark' },
  });
  expect(toUnits(guard.trigger.price)).toBe(toUnits(stop));
  expect(guard.parentClientOrderId).toBe(bid.venueClientOrderId);
  await windowsAway(page);
  const stillHere = async () => {
    await expect
      .poll(async () => {
        const seen = await ordersShown(page);
        return Array.isArray(seen) ? seen.map((o) => toUnits(o.price)).sort() : seen;
      }, wait)
      .toEqual([toUnits(stop), toUnits(entry)]);
    expect(await orders()).toEqual(before);
  };
  await stillHere();
  await expect(ticket).toBeVisible();
  await button(page, 'Order box').click();
  await dialog(page, 'Order box')
    .getByRole('button', { name: /^Close\b/ })
    .click();
  await expect(ticket).toHaveCount(0, wait);
  await stillHere();
  await button(page, 'Add a box').click();
  const gallery = dialog(page, 'Add a box');
  const choose = (label) => gallery.getByRole('button', { name: new RegExp('^' + label + '(?: |,|$)') });
  for (const label of ['Chart', 'Order book', 'Trades', 'Order Buy', 'Watchlist', 'Trading', 'Positions', 'Open orders'])
    await expect(choose(label)).toBeVisible(wait);
  await choose('Order Buy').click();
  await expect(gallery).toBeHidden();
  await expect(ticket).toBeVisible(wait);
  await stillHere();
  const row = page.getByRole('row').filter({ has: button(page, '2,900.0') });
  await place({ page, button: button(row, 'Cancel ETH limit'), list: 'Open orders' }, [entry]);
  await expect.poll(orders, wait).toEqual([]);
  await expect.poll(() => ordersShown(page), wait).toBe('none');
  expect((await venueRecord(owner, '/positions')).value).toEqual([]);
});
