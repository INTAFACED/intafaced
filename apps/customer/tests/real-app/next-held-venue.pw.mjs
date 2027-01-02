// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import {
  answer,
  anotherPrice,
  cancel,
  expectFront,
  secondDesk,
  fillTicket,
  numbersIn,
  openToTrade,
  ordersShown,
  review,
  send,
  theTrade,
  windowsAway,
  ticketLeverage,
  wholeCents,
} from './next-front.mjs';

const run = nextVenue('held');
const wait = { timeout: 30_000 };
const market = 'BTC-PERP',
  size = '0.01',
  price = '58500',
  changed = '58000',
  stop = '57000';
const dollars = (n) => {
  const cents = (n + toUnits('0.005')) / toUnits('0.01');
  return '$' + (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
};
async function ready(action, value) {
  const { sends, words } = await review(action);
  expect(sends, words).toBe(true);
  expect(numbersIn(words).map(toUnits), words).toContain(toUnits(value));
}
async function shown(page, prices) {
  await expect
    .poll(async () => {
      const rows = await ordersShown(page);
      return Array.isArray(rows) ? rows.map((o) => o.price).sort() : rows;
    }, wait)
    .toEqual(prices);
}

// Catches counting a reservation twice in Money, losing it before confirming a replacement, or keeping money locked after cancellation.
test('J-portfolio-01 #3 and #5 only the confirmed price changes what can leave, and cancel releases the exact hold', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const orders = () => read('/open-orders');
  const summary = () => read('/account-summary');
  const original = await summary();
  const money = await page.context().newPage();
  await secondDesk(money, privateKey);
  const headline = money.getByRole('heading', { name: /^(Everything you have|What could be read|In your trading account)$/ });
  const total = dollars(toUnits(START));
  const line = money.getByText('Held by orders', { exact: true });
  const listed = money.getByRole('button', { name: /BTC buy/ });
  const inspect = async (order) => {
    // J-wallet-01 #7. One pool backs both kinds of trading, even with a reservation on it.
    expect(await read('/account-mode')).toMatchObject({ mode: 'unified', spot: null, perps: null });
    const cash = (await read('/balances')).filter((b) => /^USDC/i.test(b.asset));
    expect(cash.map((b) => b.asset)).toEqual(['USDC']);
    const [pool] = cash;
    const value = (await read('/vault-holdings')).accountValue;
    expect(value.asset).toBe('USDC');
    expect(toUnits(value.amount)).toBe(toUnits(pool.total));
    expect(toUnits(pool.total)).toBe(toUnits(START));
    const account = await summary();
    const reserved = await orders();
    const kept = reserved.reduce((sum, o) => sum + toUnits(o.locked), 0n);
    const fee = reserved.find((o) => o.trigger);
    expect(reserved).toHaveLength(order ? 2 : 0);
    const protectedSale = money.getByRole('button', { name: /BTC sell/ });
    expect(toUnits(account.equity)).toBe(toUnits(START));
    expect(toUnits(original.withdrawable) - toUnits(account.withdrawable)).toBe(kept);
    await money.goto('/home');
    await expectFront(money, 'next');
    await expect(headline.locator('..').locator('strong')).toHaveText(total, wait);
    await money.getByRole('tab', { name: 'Money', exact: true }).click();
    const all = money.getByRole('region', { name: 'Everything you have', exact: true });
    await expect(all.locator('strong')).toHaveText(total, wait);
    await expect(all.getByRole('button', { name: /^Free in trading/ })).toHaveCount(1, wait);
    expect(toUnits(pool.locked)).toBe(kept);
    expect(toUnits(pool.free) + kept).toBe(toUnits(value.amount));
    const free = all.getByRole('button', { name: /^Free in trading/ }).getByText(/^\$/);
    await expect(free).toHaveText(dollars(wholeCents(toUnits(account.withdrawable))), wait);
    if (order) {
      expect(kept).toBeGreaterThan(0n);
      await expect(line.locator('..')).toContainText(dollars(kept), wait);
      await expect(listed).toHaveCount(1, wait);
      await expect(listed).toContainText(order.price);
      await expect(listed).toContainText(size);
      await expect(listed).toContainText(dollars(toUnits(order.locked)));
      expect(toUnits(fee.locked)).toBeGreaterThan(0n);
      await expect(protectedSale).toHaveCount(1, wait);
      await expect(protectedSale).toContainText(dollars(toUnits(fee.locked)));
      await expect(protectedSale).toContainText(size);
      // This exchange never says whether there is a loan, so nobody can tell what the trades can spare. Then the amount is called what it is.
      await expect(money.getByRole('button', { name: /^Exchange limit/ })).toContainText(
        dollars(wholeCents(toUnits(account.withdrawable))),
        wait,
      );
    } else {
      await expect(line).toHaveCount(0);
      await expect(listed).toHaveCount(0);
      await expect(protectedSale).toHaveCount(0);
    }
  };
  await fillTicket(page, { market, size, side: 'long', price, stop });
  await ticketLeverage(page, '5');
  const order = theTrade(page);
  await ready(order, price);
  await send(order);
  const done = await answer(order);
  expect(done.result, done.words).toBe('accepted');
  await windowsAway(page);
  await shown(page, [stop, price]);
  const resting = await orders();
  const first = resting.find((o) => !o.trigger);
  expect(first).toMatchObject({ symbol: market, status: 'open', side: 'buy', lockedAsset: 'USDC' });
  expect(toUnits(first.price)).toBe(toUnits(price));
  expect(toUnits(first.remaining)).toBe(toUnits(size));
  await inspect(first);
  const change = await anotherPrice(page, price, changed);
  await ready(change, changed);
  expect(await orders()).toEqual(resting);
  await send(change);
  const changedAnswer = await answer(change);
  expect(changedAnswer.result, changedAnswer.words).toBe('accepted');
  await windowsAway(page);
  await shown(page, [stop, changed]);
  const replacement = await orders();
  expect(replacement).toHaveLength(2);
  const next = replacement.find((o) => !o.trigger);
  expect(toUnits(next.price)).toBe(toUnits(changed));
  expect(toUnits(next.remaining)).toBe(toUnits(size));
  expect(toUnits(next.locked)).toBeLessThan(toUnits(first.locked));
  expect(toUnits(replacement.find((o) => o.trigger).trigger.price)).toBe(toUnits(stop));
  await inspect(next);
  const remove = cancel(page, changed);
  await ready(remove, changed);
  expect(await orders()).toEqual(replacement);
  await send(remove);
  await expect.poll(orders, wait).toEqual([]);
  await windowsAway(page);
  await shown(page, 'none');
  await inspect(null);
  expect(await read('/positions')).toEqual([]);
  expect(toUnits((await summary()).free)).toBe(toUnits(original.free));
  await money.close();
});
