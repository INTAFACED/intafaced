// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import {
  answer,
  expectFront,
  fillTicket,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  ticketLeverage,
  windowsAway,
} from './next-front.mjs';

const run = nextVenue('stages');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };
const entry = { market, side: 'long', size: '0.1', stop: '2800' };
async function move(price, mark = false) {
  for (const path of mark ? ['/test/ladder-mid', '/test/set-mark'] : ['/test/ladder-mid']) {
    expect((await testVenue(path, { symbol: market, price })).status).toBe(200);
  }
}
async function desk(page) {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet(market);
  await move('3000', true);
  await openToTrade(page, run.read().listed, privateKey);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const orders = () => read('/open-orders');
  const positions = () => read('/positions');
  const fills = () => read('/fills', { since: new Date(0).toISOString() });
  const history = async () => (await read('/order-history')).map((h) => h.order);
  // All fills are TEST, with no funding over the life of these trades.
  async function flat(expected, waiting = []) {
    await expect.poll(positions, wait).toEqual([]);
    await expect.poll(orders, wait).toEqual(waiting);
    const trades = await fills();
    expect(trades.map((f) => [f.symbol, f.side, fromUnits(toUnits(f.amount))]).sort()).toEqual(expected);
    const fees = trades.reduce((sum, f) => sum + toUnits(f.venueFee) + toUnits(f.builderFee), 0n);
    if (expected.length) expect(fees).toBeGreaterThan(0n);
    const pnl = trades.reduce((sum, f) => sum + toUnits(f.realisedPnl ?? '0'), 0n);
    expect(toUnits((await read('/account-summary')).equity)).toBe(toUnits(START) + pnl - fees);
    await page.reload();
    await expectFront(page, 'next');
    await expect.poll(() => positionsShown(page), wait).toBe('none');
    expect(await orders()).toEqual(waiting);
    expect(await positions()).toEqual([]);
    expect(await fills()).toEqual(trades);
  }
  return { orders, positions, history, flat };
}
const both = [
  [market, 'buy', '0.1'],
  [market, 'sell', '0.1'],
];
async function accept(action) {
  const check = await review(action);
  expect(check.sends, check.words).toBe(true);
  await send(action);
  const done = await answer(action);
  expect(done.result, done.words).toBe('accepted');
  return done.words;
}
const close = (page) => ({ page, list: 'Positions', button: page.getByRole('button', { name: 'Close all', exact: true }) });

// Catches: executing a maker-only order against the new ask, or retrying the rejected rung or its unsent neighbour (#20112).
for (const ladder of [false, true]) {
  test(
    ladder
      ? 'J-derivatives-03 a post-only ladder stops at the rejected second order'
      : 'J-derivatives-03 a reviewed post-only buy cannot take a new ask',
    async ({ page }) => {
      const { orders, positions, history, flat } = await desk(page);
      await fillTicket(page, { ...entry, price: '2960', size: ladder ? '0.3' : '0.1' });
      await ticketLeverage(page, '5');
      const form = page.getByRole('form', { name: 'Order for ' + market });
      if (ladder) {
        await form.getByRole('button', { name: '+ Ladder', exact: true }).click();
        await form.getByRole('combobox', { name: 'Orders', exact: true }).selectOption('3');
        await form.locator('[data-label="From"] input').fill('2920');
        await form.locator('[data-label="To"] input').fill('2960');
      }
      await form.getByRole('checkbox', { name: 'Post only' }).check();
      const action = theTrade(page);
      const check = await review(action);
      expect(check.sends, check.words).toBe(true);
      expect(check.words).toMatch(/post only/i);
      expect(await orders()).toEqual([]);
      // Move only the TEST book between signing and matching. A lower ask fills the first resting rung.
      const placed = new Map();
      page.on('request', (req) => {
        if (!req.url().endsWith('/api/v1/venue/prepare')) return;
        const intent = req.postDataJSON()?.intent;
        if (intent?.kind === 'place_orders') placed.set(intent.actionKey, intent.orders[0]);
      });
      const submitted = [];
      const outcomes = [];
      const path = '**/api/v1/venue/submit';
      await page.route(path, async (route) => {
        const intent = placed.get(route.request().postDataJSON().actionKey);
        if (intent) {
          submitted.push([intent.price, intent.amount, intent.timeInForce]);
          if (submitted.length === (ladder ? 2 : 1)) await move('2930');
          const response = await route.fetch();
          const { outcome } = await response.json();
          outcomes.push({ accepted: outcome.accepted, reason: outcome.refusal?.detail });
          return route.fulfill({ response });
        }
        await route.continue();
      });
      try {
        await send(action);
        const done = await answer(action);
        expect(done.result, done.words).toBe(ladder ? 'accepted' : 'refused');
        expect(done.words).toMatch(/post.only|take liquidity/i);
        expect(submitted).toEqual(
          ladder
            ? [
                ['2960', '0.1', 'ALO'],
                ['2940', '0.1', 'ALO'],
              ]
            : [['2960', '0.1', 'ALO']],
        );
        expect(outcomes.map((o) => o.accepted)).toEqual(ladder ? [true, false] : [false]);
        expect(outcomes.at(-1).reason).toMatch(/post.only order would take liquidity/i);
        const buys = (await history()).filter((o) => !o.reduceOnly && o.status === 'filled');
        expect(buys.map((o) => [o.price, o.filled])).toEqual(ladder ? [['2960', '0.1']] : []);
        if (ladder) {
          expect(done.words).toContain('1 of 3 orders placed');
          expect(await positions()).toMatchObject([{ symbol: market, side: 'long', size: '0.1' }]);
          expect(await orders()).toMatchObject([{ reduceOnly: true, remaining: '0.1', trigger: { role: 'stop_loss' } }]);
        }
      } finally {
        await page.unroute(path);
        await move('3000');
      }
      if (ladder) await accept(close(page));
      await flat(ladder ? both : []);
    },
  );
}

// Catches: a target firing twice or leaving its sibling stop behind after the isolated position is flat (#20112).
test('J-derivatives-03 a late post-only fill is protected and its isolated target closes it once', async ({ page }) => {
  const { orders, positions, history, flat } = await desk(page);
  await fillTicket(page, { ...entry, price: '2960', target: '3200' });
  await ticketLeverage(page, '5');
  await page.getByRole('checkbox', { name: 'Post only' }).check();
  await accept(theTrade(page));
  const receipt = page.locator('dialog.review');
  await expect(receipt).toContainText('Limit order placed', wait);
  await expect(receipt).toContainText('Awaiting fill', wait);
  const initial = await orders();
  expect(initial).toHaveLength(3);
  const parent = initial.find((o) => !o.trigger);
  expect(parent).toMatchObject({ remaining: '0.1', filled: '0', timeInForce: 'ALO' });
  expect(initial.filter((o) => o.waitsForEntry && o.parentClientOrderId === parent.venueClientOrderId)).toHaveLength(2);
  expect(await positions()).toEqual([]);
  try {
    await move('2950');
    await expect.poll(positions, wait).toMatchObject([{ symbol: market, marginMode: 'isolated', side: 'long', size: '0.1' }]);
    await expect(receipt).toContainText('Trade filled', wait);
    await expect(receipt).toContainText('Active', wait);
    await move('3250', true);
    await expect.poll(positions, wait).toEqual([]);
    const exits = (await history()).filter((o) => o.trigger);
    expect(exits.map((o) => [o.trigger.role, o.status, o.filled]).sort()).toEqual([
      ['stop_loss', 'canceled', '0'],
      ['take_profit', 'filled', '0.1'],
    ]);
    await flat(both);
  } finally {
    await move('3000', true);
  }
});

// Catches: a blanket sweep dropping another market's entry or its attached protection, or leaving a stop on the closed trade (#20112).
test('J-derivatives-05 Close all leaves an unrelated waiting entry and its own stop together', async ({ page }) => {
  const { orders, flat } = await desk(page);
  await fillTicket(page, entry);
  await accept(theTrade(page));
  await windowsAway(page);
  await fillTicket(page, { market: 'BTC-PERP', side: 'short', size: '0.005', price: '61000', stop: '62000' });
  await accept(theTrade(page));
  const other = (await orders()).filter((o) => o.symbol === 'BTC-PERP');
  expect(other).toHaveLength(2);
  const sell = other.find((o) => !o.trigger);
  expect(sell).toMatchObject({ side: 'sell', price: '61000', remaining: '0.005', filled: '0' });
  expect(other.find((o) => o.trigger)).toMatchObject({
    waitsForEntry: true,
    parentClientOrderId: sell.venueClientOrderId,
    trigger: { role: 'stop_loss', price: '62000' },
  });
  await accept(close(page));
  await flat(both, other);
});
