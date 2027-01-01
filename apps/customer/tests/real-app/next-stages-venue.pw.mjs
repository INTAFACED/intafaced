// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { testVenue, venueRecord, venueAccount } from './venue.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import {
  answer,
  expectFront,
  fillTicket,
  openToTrade,
  positionsShown,
  readyToTrade,
  sizeIn,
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
async function desk(page, withBitcoin = false) {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet(market);
  if (withBitcoin)
    await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), {
      kind: 'update_leverage',
      symbol: 'BTC-PERP',
      leverageBps: 50_000,
      marginMode: 'isolated',
    });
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
  return { owner, read, orders, positions, history, flat };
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

// Change the TEST market only after the reviewed order has been signed. The exchange still decides every outcome.
async function atSubmit(page, act, change) {
  const seen = new Map();
  const prepared = (req) => {
    if (!req.url().endsWith('/api/v1/venue/prepare')) return;
    const intent = req.postDataJSON()?.intent;
    if (intent?.kind === 'place_orders') seen.set(intent.actionKey, intent.orders[0]);
    if (intent?.kind === 'place_order') seen.set(intent.clientOrderKey, intent);
  };
  const path = '**/api/v1/venue/submit';
  const submitted = [];
  const outcomes = [];
  page.on('request', prepared);
  await page.route(path, async (route) => {
    const intent = seen.get(route.request().postDataJSON().actionKey);
    if (!intent) return route.continue();
    submitted.push([intent.price, intent.amount, intent.timeInForce]);
    await change(submitted.length);
    const response = await route.fetch();
    const { outcome } = await response.json();
    outcomes.push({ accepted: outcome.accepted, reason: outcome.refusal?.detail });
    return route.fulfill({ response });
  });
  try {
    await send(act);
    return { done: await answer(act), submitted, outcomes };
  } finally {
    page.off('request', prepared);
    await page.unroute(path);
  }
}

// Catches: a maker-only buy taking a new ask, or a declined order reserving money on reload (#20112).
test('J-cex-spot-02 a reviewed post-only buy cannot take a new ask', async ({ page }) => {
  const { read, orders, history, flat } = await desk(page);
  // The simulator offers post only on spot. BTC is the coin with a seeded book.
  const symbol = 'BTC-USDC';
  const book = async (price) => expect((await testVenue('/test/ladder-mid', { symbol, price })).status).toBe(200);
  const before = await read('/balances');
  await page.goto('/trade/futures?symbol=BTC-USDC');
  await expectFront(page, 'next');
  const form = page.getByRole('form', { name: 'Order for ' + symbol });
  await form.getByRole('button', { name: 'Buy', exact: true }).click();
  await form.getByRole('button', { name: 'limit', exact: true }).click();
  await sizeIn(form, 'base');
  await form.locator('[data-label="Size"] input').fill('0.001');
  await form.locator('[data-label="Limit price"] input').fill('59000');
  await form.getByRole('checkbox', { name: 'Post only' }).check();
  await readyToTrade(page);
  const action = theTrade(page);
  const check = await review(action);
  expect(check.sends, check.words).toBe(true);
  expect(check.words).toMatch(/post only/i);
  expect(await orders()).toEqual([]);
  try {
    const { done, submitted, outcomes } = await atSubmit(page, action, () => book('58900'));
    expect(submitted).toEqual([['59000', '0.001', 'ALO']]);
    expect(outcomes).toEqual([{ accepted: false, reason: 'post-only order would take liquidity' }]);
    expect(done.result, done.words).toBe('refused');
    expect(done.words).toMatch(/post.only|take liquidity/i);
    await flat([]);
    expect(await history()).toEqual([]);
    expect(await read('/balances')).toEqual(before);
  } finally {
    await book('60000');
  }
});

// Catches: retrying the second order or placing the third after a definite rejection, and exits without entries (#20112).
test('J-derivatives-03 a ladder stops at the rejected second order', async ({ page }) => {
  const { owner, orders, positions, history, flat } = await desk(page);
  await fillTicket(page, { ...entry, price: '2960', size: '0.3' });
  await ticketLeverage(page, '5');
  const form = page.getByRole('form', { name: 'Order for ' + market });
  await form.getByRole('button', { name: '+ Ladder', exact: true }).click();
  await form.getByRole('combobox', { name: 'Orders', exact: true }).selectOption('3');
  await form.locator('[data-label="From"] input').fill('2920');
  await form.locator('[data-label="To"] input').fill('2960');
  const action = theTrade(page);
  const check = await review(action);
  expect(check.sends, check.words).toBe(true);
  expect(check.words).toContain('Buy 0.3 ETH · 3 limit orders');
  expect(await orders()).toEqual([]);
  const account = await venueAccount(owner);
  const set = async (mode, actionsToday) =>
    expect((await testVenue('/test/account-mode', { account, mode, actionsToday })).status).toBe(200);
  // The simulator only permits a mode change while no orders rest. Use the same mode through the final close.
  await set('unified', 0);
  try {
    const { done, submitted, outcomes } = await atSubmit(page, action, async (n) => {
      if (n === 2) await set('unified', 50000);
    });
    expect(submitted).toEqual([
      ['2960', '0.1', 'GTC'],
      ['2940', '0.1', 'GTC'],
    ]);
    expect(outcomes.map((o) => o.accepted)).toEqual([true, false]);
    expect(outcomes[1].reason).toContain('50,000 actions for today');
    expect(done.result, done.words).toBe('accepted');
    expect(done.words).toContain('1 of 3 orders placed');
    const open = await orders();
    expect(open).toHaveLength(2);
    const buy = open.find((o) => !o.trigger);
    expect(buy).toMatchObject({ side: 'buy', price: '2960', remaining: '0.1', filled: '0' });
    expect(open.find((o) => o.trigger)).toMatchObject({
      waitsForEntry: true,
      parentClientOrderId: buy.venueClientOrderId,
      remaining: '0.1',
    });
    expect(await positions()).toEqual([]);
  } finally {
    await set('unified', 0);
  }
  try {
    await move('2950');
    await expect.poll(positions, wait).toMatchObject([{ symbol: market, side: 'long', size: '0.1' }]);
    expect(await orders()).toMatchObject([{ reduceOnly: true, remaining: '0.1', trigger: { role: 'stop_loss' } }]);
    const buys = (await history()).filter((o) => !o.reduceOnly && o.status === 'filled');
    expect(buys.map((o) => [o.price, o.filled])).toEqual([['2960', '0.1']]);
  } finally {
    await move('3000');
  }
  await accept(close(page));
  await flat(both);
});

// Catches: a target firing twice or leaving its sibling stop behind after the isolated position is flat (#20112).
test('J-derivatives-03 a late limit fill is protected and its isolated target closes it once', async ({ page }) => {
  const { orders, positions, history, flat } = await desk(page);
  await fillTicket(page, { ...entry, price: '2960', target: '3200' });
  await ticketLeverage(page, '5');
  await accept(theTrade(page));
  const receipt = page.locator('dialog.review');
  await expect(receipt).toContainText('Order placed · Waiting to fill', wait);
  await expect(receipt).toContainText('Awaiting fill', wait);
  const initial = await orders();
  expect(initial).toHaveLength(3);
  const parent = initial.find((o) => !o.trigger);
  expect(parent).toMatchObject({ remaining: '0.1', filled: '0', timeInForce: 'GTC' });
  expect(initial.filter((o) => o.waitsForEntry && o.parentClientOrderId === parent.venueClientOrderId)).toHaveLength(2);
  expect(await positions()).toEqual([]);
  try {
    await move('2950');
    await expect.poll(positions, wait).toMatchObject([{ symbol: market, marginMode: 'isolated', side: 'long', size: '0.1' }]);
    await expect(receipt).toContainText('Order filled', wait);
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
  const { orders, flat } = await desk(page, true);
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
