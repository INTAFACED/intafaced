// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, testVenue, venueInfo, venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import {
  answer,
  expectFront,
  fillTicket,
  numbersIn,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  windowsAway,
  ticketLeverage,
} from './next-front.mjs';

const run = nextVenue('exits');
const wait = { timeout: 30_000 };
const market = 'ETH-PERP';
const entry = '3000';
const stop = '2850';
const target = '3200';
const size = '0.8';
const filled = '0.5';
const record = async (owner, path, extra) => (await venueRecord(owner, path, extra)).value;
const decimal = (amount) => fromUnits(toUnits(amount));
const stand = async (price) => {
  for (const path of ['/test/ladder-mid', '/test/set-mark']) expect((await testVenue(path, { symbol: market, price })).status).toBe(200);
};
async function sellPart() {
  const seller = 'next-exits-' + randomBytes(6).toString('hex');
  const owner = otherTraderKey(seller).address.toLowerCase();
  const { chainId } = await venueInfo();
  expect(await testDeposit(owner, 'USDC', '3000', chainId + ':0x' + randomBytes(32).toString('hex') + ':0')).toBe(true);
  await otherTraderRun(seller, { kind: 'update_leverage', symbol: market, leverageBps: 50_000, marginMode: 'isolated' });
  await otherTraderRun(seller, {
    kind: 'place_order',
    symbol: market,
    side: 'sell',
    type: 'limit',
    amount: filled,
    price: entry,
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: 'order:' + owner + ':' + seller + ':sell',
  });
}
async function confirm(action, figures) {
  const { sends, words } = await review(action);
  expect(sends, words).toBe(true);
  for (const figure of figures) expect(numbersIn(words).map(toUnits), words).toContain(toUnits(figure));
  await send(action);
  const done = await answer(action);
  expect(done.result, done.words).toBe('accepted');
}
async function position(page, amount, side, prices) {
  await windowsAway(page);
  const exits = page.getByRole('button', { name: 'Edit ETH exits', exact: true });
  const row = page.getByRole('row').filter({ has: exits });
  await expect(row).toContainText(side, wait);
  await expect(row.getByRole('cell').filter({ hasText: new RegExp('^' + amount.replace('.', '\\.') + '0*\\s*ETH$') })).toBeVisible(wait);
  await expect(exits).toHaveText(prices, wait);
}

// Catches protection covering the requested amount instead of the fill, or the unfilled remainder taking its protection with it.
test('J-derivatives-03 #4 only the filled part gets a stop and target, and neither follows the next position', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  await stand(entry);
  await openToTrade(page, run.read().listed, privateKey);
  const orders = () => record(owner, '/open-orders');
  const positions = () => record(owner, '/positions');
  const byId = (venueClientOrderId) => record(owner, '/order-by-client-id', { venueClientOrderId });
  const writes = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/api\/v1\/venue\/(prepare|submit|protections)$/.test(req.url()))
      writes.push(new URL(req.url()).pathname);
  });
  await fillTicket(page, { market, side: 'long', price: entry, size, stop, target: '2950' });
  const ticket = page.getByRole('form', { name: 'Order for ' + market });
  await expect(ticket.getByRole('status').filter({ hasText: /take profit has to be above 3,000/ })).toBeVisible(wait);
  await expect(theTrade(page).button).toBeDisabled();
  expect(writes).toEqual([]);
  expect(await orders()).toEqual([]);
  await ticketLeverage(page, '5');
  await ticket.getByRole('textbox', { name: 'Take profit price' }).fill(target);
  await confirm(theTrade(page), [size, entry, stop, target]);
  await expect.poll(orders, wait).toHaveLength(3);
  const initial = await orders();
  const first = initial.find((o) => !o.trigger);
  expect(first).toMatchObject({ type: 'limit', status: 'open', symbol: market, side: 'buy' });
  expect(decimal(first.amount)).toBe(size);
  expect(decimal(first.filled)).toBe('0');
  const parent = first.venueClientOrderId;
  expect(Boolean(parent)).toBe(true);
  const legs = async () => (await orders()).filter((o) => o.trigger);
  const ids = async () => (await legs()).map((o) => o.venueOrderId).sort();
  const originals = await ids();
  expect(new Set(originals).size).toBe(2);
  expect((await legs()).every((o) => o.waitsForEntry && o.parentClientOrderId === parent)).toBe(true);
  expect(await positions()).toEqual([]);
  await windowsAway(page);
  // The exits must work while the person is looking at another market.
  await fillTicket(page, { market: 'BTC-PERP', side: 'long', size: '0.01', stop: '57000' });
  await expect(page.getByRole('form', { name: 'Order for BTC-PERP' })).toBeVisible();
  await sellPart();
  await expect.poll(() => byId(parent), wait).toMatchObject({ status: 'partially_filled' });
  expect(decimal((await byId(parent)).filled)).toBe(filled);
  const protectedPart = async () => {
    const open = await positions();
    expect(open).toHaveLength(1);
    expect(decimal(open[0].size)).toBe(filled);
    // Attached triggers wait for a full fill. The engine sends a distinct reduce-only pair for the part already bought.
    const standing = async () => (await legs()).filter((o) => !o.waitsForEntry);
    await expect.poll(standing, wait).toHaveLength(2);
    const pair = await standing();
    expect(pair.map((o) => [o.trigger.role, decimal(o.trigger.price)]).sort()).toEqual([
      ['stop_loss', stop],
      ['take_profit', target],
    ]);
    for (const leg of pair) {
      expect(leg).toMatchObject({ symbol: market, reduceOnly: true, side: 'sell', trigger: { state: 'waiting', source: 'mark' } });
      expect(originals).not.toContain(leg.venueOrderId);
      expect(leg.waitsForEntry).toBeFalsy();
      expect(decimal(leg.remaining)).toBe(filled);
    }
    await expect.poll(() => positionsShown(page), wait).toMatchObject([{ market, side: 'long', size: filled, stop: '2850.0' }]);
    await position(page, filled, 'Long', '2,850.0 / 3,200.0');
  };
  await protectedPart();
  const booked = await ids();
  expect(booked).toHaveLength(4);
  const cancel = { page, list: 'Open orders', button: page.getByRole('button', { name: 'Cancel ETH limit', exact: true }) };
  await confirm(cancel, [entry]);
  await expect.poll(ids, wait).toEqual(booked.filter((id) => !originals.includes(id)));
  await expect.poll(() => byId(parent), wait).toMatchObject({ status: 'canceled' });
  expect(decimal((await byId(parent)).filled)).toBe(filled);
  await protectedPart();
  const covered = await legs();
  const take = covered.find((o) => o.trigger.role === 'take_profit');
  const cut = covered.find((o) => o.trigger.role === 'stop_loss');
  try {
    await stand('3250');
    await expect.poll(positions, wait).toEqual([]);
    await expect.poll(orders, wait).toEqual([]);
    const fired = await byId(take.venueClientOrderId);
    expect(fired).toMatchObject({ status: 'filled', reduceOnly: true, trigger: { state: 'triggered' } });
    expect(decimal(fired.filled)).toBe(filled);
    const unused = await byId(cut.venueClientOrderId);
    expect(unused.status).toBe('canceled');
    expect(decimal(unused.filled)).toBe('0');
    await expect.poll(() => positionsShown(page), wait).toBe('none');
  } finally {
    await stand(entry);
  }
  await fillTicket(page, { market, side: 'short', size: '0.2', stop: '3100' });
  await confirm(theTrade(page), ['0.2', '3100']);
  await position(page, '0.2', 'Short', '3,100.0 / None');
  const fresh = await orders();
  expect(fresh).toHaveLength(1);
  expect(fresh[0]).toMatchObject({ side: 'buy', reduceOnly: true, trigger: { role: 'stop_loss', state: 'waiting', source: 'mark' } });
  expect(decimal(fresh[0].remaining)).toBe('0.2');
  expect(decimal(fresh[0].trigger.price)).toBe('3100');
  expect(covered.some((o) => o.venueOrderId === fresh[0].venueOrderId)).toBe(false);

  // Catches: S doing nothing on a desk reached from another room, whose lists stay in the page unseen (#19687). By address none is there.
  await page.goto('/home');
  await expectFront(page, 'next');
  await page.getByRole('tab', { name: 'Markets', exact: true }).click();
  const markets = page.getByRole('listbox', { name: 'Markets', includeHidden: true });
  await expect(markets).toBeVisible(wait);
  await page.getByRole('button', { name: 'Open the desk', exact: true }).click();
  await position(page, '0.2', 'Short', '3,100.0 / None');
  await expect(markets).toBeHidden();
  await expect(markets, 'the room they left is still in the page').toBeAttached();
  // By its market: the row hides its exits button while the stop moves.
  const mine = page.locator('table.openPositions tr[data-market="ETH-PERP"]:visible');
  await mine.getByRole('cell').filter({ hasText: '3,000' }).first().click();
  await expect(mine).toBeFocused();
  await page.keyboard.press('s');
  await expect(mine).toContainText('Stop 3,100.0');
  await page.keyboard.press('Escape');
  await expect(mine).not.toContainText('Stop 3,100.0');
  expect(await orders()).toEqual(fresh);
});

// Catches: exits for only a part of the trade pushing Close off the table at 1440 × 900 (#22456).
test('Half and Close are whole beside a stop and a take profit for a part of the trade', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  const btc = { market: 'BTC-PERP', side: 'long', stop: '57000' };
  const { privateKey } = await wallet(btc.market);
  await openToTrade(page, run.read().listed, privateKey);
  await fillTicket(page, { ...btc, size: '0.0061' });
  await confirm(theTrade(page), ['0.0061', '57000']);
  await windowsAway(page);
  await fillTicket(page, { ...btc, size: '0.0031', target: '66000' });
  await page.getByRole('form', { name: 'Order for BTC-PERP' }).getByRole('checkbox', { name: 'Stop loss', exact: true }).uncheck();
  await confirm(theTrade(page), ['0.0031', '66000']);
  await windowsAway(page);
  const row = page.locator('table.openPositions tr[data-market="BTC-PERP"]:visible');
  await expect(row.getByRole('button', { name: 'Edit BTC exits', exact: true })).toContainText(
    /Partial · 0\.0061.* \/ Partial · 0\.0031/,
    wait,
  );
  for (const name of ['Close half of BTC', 'Close'])
    await expect
      .poll(
        () =>
          row.getByRole('button', { name, exact: true }).evaluate((button) => {
            const end = (el) => el.getBoundingClientRect().right;
            return end(button) <= end(button.closest('.scroll'));
          }),
        { ...wait, message: `${name} is whole` },
      )
      .toBe(true);
});
