// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signIn, signUp } from './desk.mjs';
import { api, fromUnits, journeyState, restartService, restartWithSetting, signOutBrowser, toUnits } from './stack.mjs';
import { afterClosing } from './next-balances.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { sameDecimal, testDeposit, testVenue, venueForThisFile, venueRecord } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import {
  allowStops,
  accountShown,
  anotherPrice,
  anotherStop,
  answer,
  cancel,
  closeAll,
  closeHalf,
  expectFront,
  expectSignedIn,
  feeShown,
  fillTicket,
  goToSignIn,
  moneyShown,
  numbersIn,
  openToTrade,
  ordersShown,
  positionsShown,
  review,
  readyToTrade,
  secondDesk,
  send,
  signInThere,
  signOutThere,
  theTrade,
  windowsAway,
} from './next-front.mjs';
import { answersOf, asksOf } from './gathered.mjs';

// The new front (apps/customer/src/next) in a real browser, before it replaces today's screens: a person gets it only by the
// server's word, places an order with its stop, changes it and closes it, and sees the amounts the exchange itself has on record.
// The TEST exchange takes orders the way Hyperliquid does: a trading session's key signs them, an order and its stop leave in one
// signed action, and a stop looks at the mark price. Every walk has a wallet of its own, so each stands alone and can be run
// again. Every figure is TEST.
const AS_HYPERLIQUID = { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20 };
const START = '1000';
const run = journeyState(`next-front-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const FRONT = 'LOCAL_STACK_NEXT_FRONT';

test.describe.configure({ mode: 'default' });
venueForThisFile(test);
/** TEST setup: two people, and only the first one's account is on the server's list for the new front. */
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  if (!(process.env.JOURNEY_RUN_ID && run.read().listed)) {
    const page = await browser.newPage();
    try {
      const listed = await signUp(page, 'nextyes', { landing: '/verification' });
      await signOutBrowser(page.context());
      const other = await signUp(page, 'nextno', { landing: '/verification' });
      run.reset({ listed: { ...listed, userId: (await api(listed)).userId }, other });
    } finally {
      await page.close();
    }
  }
  expect((await testVenue('/test/switches', AS_HYPERLIQUID)).body).toMatchObject(AS_HYPERLIQUID);
  for (const symbol of ['BTC-PERP', 'ETH-PERP'])
    expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  restartWithSetting('identity', FRONT, run.read().listed.userId);
});
test.afterAll(async () => {
  test.setTimeout(120_000);
  restartWithSetting('identity', FRONT, null);
});

/** TEST setup: a new wallet with TEST money at the exchange, and the leverage that exchange wants set before an order. */
async function wallet(market) {
  const privateKey = testWalletKey();
  const key = privateKeyToAccount(privateKey);
  const owner = key.address.toLowerCase();
  const venue = await venueNow();
  expect(await testDeposit(owner, 'USDC', START, `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await signedOnVenue(venue, key, { kind: 'update_leverage', symbol: market, leverageBps: 50_000, marginMode: 'isolated' });
  return { privateKey, owner };
}

// ── the exchange's own record, which every figure on the page is held against ──

const record = async (owner, path, more) => (await venueRecord(owner, path, more)).value;
const plain = (amount) => fromUnits(toUnits(amount));
/** What the exchange holds for this wallet: its positions, the stops with what they would leave open, and the orders that wait. */
async function atTheExchange(owner) {
  const [positions, orders] = await Promise.all([record(owner, '/positions'), record(owner, '/open-orders')]);
  const open = positions.reduce((sum, one) => sum + toUnits(one.size), 0n);
  const falls = (one) => (one.waitsForEntry ? ' waits' : toUnits(one.remaining) < open ? ' covers a part' : '');
  return {
    positions: positions.map((one) => `${one.side} ${plain(one.size)} ${one.symbol}`),
    stops: orders
      .filter((one) => one.trigger)
      .map((one) => `${one.trigger.role} ${plain(one.trigger.price)}${falls(one)}`)
      .sort(),
    orders: orders.filter((one) => !one.trigger).map((one) => `${one.side} ${plain(one.remaining)} at ${plain(one.price)}`),
  };
}
const stands = (owner, what, message) => expect.poll(() => atTheExchange(owner), { timeout: 30_000, message }).toEqual(what);
/** How many orders to open something this wallet ever sent. */
const entries = async (owner) => (await record(owner, '/order-history')).filter(({ order }) => !order.trigger && !order.reduceOnly).length;

/** Equity and what lies free, on the page, are what the exchange says: to the last digit. */
async function honestAccount(page, owner) {
  const off = async () => {
    const [shown, summary] = await Promise.all([accountShown(page), record(owner, '/account-summary')]);
    return ['equity', 'free'].flatMap((name) =>
      shown[name] !== null && sameDecimal(shown[name], summary[name]) ? [] : [`${name} ${shown[name]}, on record ${summary[name]}`],
    );
  };
  await expect.poll(off, { timeout: 30_000, message: 'the account on the page is the one on record' }).toEqual([]);
}

/** The one open position on the page has the size, the entry and the stop of the exchange's record. */
async function honestPosition(page, owner, { market, size, stop }) {
  const [held] = await record(owner, '/positions');
  expect(held?.symbol).toBe(market);
  const off = async () => {
    const shown = await positionsShown(page);
    if (!Array.isArray(shown) || shown.length !== 1) return shown;
    const [one] = shown;
    const wanted = { size, entry: held.entryPrice, stop };
    return Object.entries(wanted).flatMap(([name, value]) =>
      one[name] !== null && sameDecimal(one[name], value) ? [] : [`${name} ${one[name]}, on record ${value}`],
    );
  };
  await expect.poll(off, { timeout: 30_000, message: 'the position on the page is the one on record' }).toEqual([]);
}

/**
 * With nothing open: what came in, what closing made and what it cost are what the exchange has on record, and together they are what lies there now. The
 * parts of what changed add up to the last digit.
 */
async function honestMoney(page, owner) {
  const off = async () => {
    const [shown, summary, fills] = await Promise.all([
      moneyShown(page),
      record(owner, '/account-summary'),
      record(owner, '/fills', { since: new Date(0).toISOString() }),
    ]);
    const sum = (of) => fromUnits(fills.reduce((all, one) => all + of(one), 0n));
    const wanted = {
      'sum-in': START,
      'sum-out': '0',
      'sum-closed': sum((one) => toUnits(one.realisedPnl ?? '0')),
      'sum-fees': sum((one) => -toUnits(one.venueFee) - toUnits(one.builderFee)),
      'sum-net': summary.equity,
      // nothing is open any more, so what trading made is what closing made
      'trading-from': '0',
      'trading-trading': sum((one) => toUnits(one.realisedPnl ?? '0')),
      'trading-to': summary.equity,
    };
    const wrong = Object.entries(wanted).flatMap(([name, value]) =>
      shown[name] && sameDecimal(shown[name], value) ? [] : [`${name} ${shown[name]}, on record ${value}`],
    );
    if (wrong.length > 0) return wrong;
    const parts = ['deposits', 'withdrawals', 'trading', 'coins', 'funding', 'fees'].map((name) => toUnits(shown[`trading-${name}`]));
    const left = toUnits(shown['trading-to']) - toUnits(shown['trading-from']) - parts.reduce((all, one) => all + one, 0n);
    return left === 0n ? [] : [`the parts of what changed leave ${fromUnits(left)} over`];
  };
  await expect.poll(off, { timeout: 45_000, message: 'what the page says about the money is on record' }).toEqual([]);
}

/** Its review names these figures, and nothing leaves the browser before Send. */
async function reviewed(page, one, figures) {
  await allowStops(one);
  const sent = [];
  const watch = (request) => request.url().endsWith('/api/v1/venue/submit') && sent.push(request.url());
  page.on('request', watch);
  const { sends, words } = await review(one);
  page.off('request', watch);
  expect(sends, `reviewed: ${words}`).toBe(true);
  const named = numbersIn(words);
  for (const figure of figures) expect(named, `the review names ${figure}: ${words}`).toContain(figure);
  expect(sent, 'a review sends nothing').toEqual([]);
}

/** Opens a long at market with its stop, from the ticket to the exchange's yes. */
async function open(page, owner, { market, size, stop }) {
  await fillTicket(page, { market, side: 'long', size, stop });
  await reviewed(page, theTrade(page), [size, stop]);
  await send(theTrade(page));
  const { result, words } = await answer(theTrade(page));
  expect(result, words).toBe('accepted');
  await stands(owner, { positions: [`long ${size} ${market}`], stops: [`stop_loss ${stop}`], orders: [] }, 'the trade and its stop');
}

// Catches: somebody who isn't on the server's list getting the new front, a listed person who can't get in, and a sign-out there
// that leaves them signed in. The unit tests of the door never load the built page, whose files both fronts share.
test('only an account on the server’s list gets the new front, stays signed in there, and signs out for good', async ({ page }) => {
  test.setTimeout(150_000);
  const { listed, other } = run.read();
  const signedIn = async () => (await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt');

  await signIn(page, other, '/verification');
  await page.reload();
  await expectFront(page, 'today');
  // Whoever sets the browser's own memory by hand is asked about at the server, and that says no. Not before this page knows who
  // is signed in: it writes the server's answer down then, over what is set here.
  await expect(page.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => localStorage.setItem('intafaced.front.v1', 'next'));
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('intafaced.front.v1')).catch(() => 'next'), { timeout: 30_000 })
    .toBeNull();
  await expectFront(page, 'today');

  // The first person is still signed in here: who signs in over them goes on to the next page too, and gets their own front (#17293).
  await signIn(page, listed, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await expectSignedIn(page, listed);
  await page.reload();
  await expectFront(page, 'next');
  await expectSignedIn(page, listed);
  expect(await signedIn()).toBe(true);

  // A browser that holds the sign-in and was never told which front this is opens it at its first page, without a second load by hand.
  await page.evaluate(() => localStorage.removeItem('intafaced.front.v1'));
  await page.goto('/home');
  await expectFront(page, 'next');
  await expectSignedIn(page, listed);

  // Whoever had the new front here keeps it after signing out: the door they know is the one they come back to.
  await signOutThere(page);
  await expectFront(page, 'next');
  await expect.poll(signedIn, { timeout: 30_000, message: 'the sign-in is gone from this browser' }).toBe(false);
  await page.reload();
  await expectFront(page, 'next');
  // Somebody else who signs in there gets the front the server gives them.
  await page.goto('/login?redirect=/home');
  await signInThere(page, other);
  await expectFront(page, 'today');
});

// Catches: a browser that was never here getting today's screens or today's sign-in page; and one that used the new front and lost its
// sign-in finding no way back in: the desk drawn at the sign-in page too, or a button that leads nowhere (#17252). The unit tests of
// the door press nothing and draw no page.
test('with the new front open to everybody, a new browser gets in, and a browser whose sign-in is gone signs in again', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { listed, other } = run.read();
  restartWithSetting('identity', FRONT, 'everyone');
  try {
    await page.goto('/');
    await expectFront(page, 'next');
    // An address that only today's app had opens the new front too, which says that it isn't there yet.
    await page.goto('/help');
    await expectFront(page, 'next');
    await expect(page.getByText('Help has no page in this app yet.')).toBeVisible({ timeout: 30_000 });
    await page.goto('/login?redirect=/home');
    await expectFront(page, 'next');
    await signInThere(page, other);
    await expectFront(page, 'next');
    await expectSignedIn(page, other);

    // The cookies go and the browser's memory of the new front stays.
    await signOutBrowser(page.context());
    await page.goto('/trade/futures?symbol=ETH-PERP');
    await expectFront(page, 'next');
    await goToSignIn(page);
    await signInThere(page, other);
    await expect(page, 'back where the person was').toHaveURL(/\/trade\/futures\?.*ETH-PERP/);
    await page.reload();
    await expectFront(page, 'next');
    await expectSignedIn(page, other);

    // The same by the address of the sign-in page alone.
    await signOutBrowser(page.context());
    await page.goto('/login?redirect=/verification');
    await expectFront(page, 'next');
    await signInThere(page, other);
    // A link from Support opens its page, and takes the new front from nobody: not from somebody either who goes on before the server
    // has said who they are. It never says so there (#17275).
    const onTheLink = () => new URL(page.url()).pathname === '/support/guest/verify';
    await page.route('**/api/identity/trpc/auth.refresh*', (route) => (onTheLink() ? undefined : route.continue()));
    await page.goto('/support/guest/verify');
    await expectFront(page, 'today');
    await page.goto('/home');
    await expectFront(page, 'next');
    await expectSignedIn(page, other);
  } finally {
    restartWithSetting('identity', FRONT, listed.userId);
  }
});

// Catches: an order that leaves without its stop, twice, or in another size than was reviewed; and an account, a position or a fee
// that the page shows other than the exchange has it. The engine's unit tests answer for the exchange and draw no page.
test('an order at market goes once, with its stop, and every amount is the exchange’s own', async ({ page }) => {
  test.setTimeout(180_000);
  const trade = { market: 'BTC-PERP', size: '0.01', stop: '58000' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey);
  await honestAccount(page, owner);
  expect(sameDecimal((await accountShown(page)).equity, START)).toBe(true);

  await fillTicket(page, { ...trade, side: 'long' });
  await expect.poll(() => feeShown(page), { timeout: 30_000, message: 'the ticket says what the trade costs' }).not.toBeNull();
  const fee = await feeShown(page);
  const began = Date.now() - 60_000;
  await open(page, owner, trade);

  expect(await entries(owner), 'two presses on Send are one order').toBe(1);
  const fills = await record(owner, '/fills', { since: new Date(began).toISOString() });
  const paid = fills.reduce((sum, one) => sum + toUnits(one.venueFee) + toUnits(one.builderFee), 0n);
  expect(paid > 0n, 'the exchange took a fee').toBe(true);
  expect(toUnits(fee) >= paid, `the ticket said ${fee}, and no more than that was taken`).toBe(true);
  await honestPosition(page, owner, trade);
  await honestAccount(page, owner);
});

// Catches: a stop that isn't moved or is lost on the way, a close of another size than the button says, and a stop left behind that
// would act on the next trade.
test('the stop of a position moves, half of it closes under that stop, and closing all leaves nothing behind', async ({ page }) => {
  test.setTimeout(240_000);
  const trade = { market: 'ETH-PERP', size: '0.2', stop: '2850' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey);
  await open(page, owner, trade);
  await honestPosition(page, owner, trade);

  const move = await anotherStop(page, trade.market, '2900');
  await reviewed(page, move, ['2900']);
  await send(move);
  await stands(owner, { positions: ['long 0.2 ETH-PERP'], stops: ['stop_loss 2900'], orders: [] }, 'one stop, at its new price');
  await honestPosition(page, owner, { ...trade, stop: '2900' });

  const half = closeHalf(page, trade.market);
  await reviewed(page, half, ['0.1']);
  await send(half);
  await stands(owner, { positions: ['long 0.1 ETH-PERP'], stops: ['stop_loss 2900'], orders: [] }, 'half is left, and its stop');
  await honestPosition(page, owner, { ...trade, size: '0.1', stop: '2900' });

  const all = closeAll(page, trade.market);
  await reviewed(page, all, ['0.1']);
  await send(all);
  await stands(owner, { positions: [], stops: [], orders: [] }, 'nothing is open and nothing rests');
  await expect.poll(() => positionsShown(page), { timeout: 30_000 }).toBe('none');
  await honestAccount(page, owner);
  // Catches: a cent lost, or the fee counted twice, in the rooms people read. The exact breakdown below has its own rendering.
  await afterClosing(page, owner, START);
  await honestMoney(page, owner);
});

// Catches: a changed order that rests twice, at its old price or without its stop, and a cancel that leaves something resting.
test('an order that waits gets another price and keeps its stop, and a cancel takes both away', async ({ page }) => {
  test.setTimeout(240_000);
  const trade = { market: 'BTC-PERP', side: 'long', size: '0.01', price: '58500', stop: '57000' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey);
  const rests = (price) => ({ positions: [], stops: ['stop_loss 57000 waits'], orders: [`buy 0.01 at ${price}`] });

  await fillTicket(page, trade);
  await reviewed(page, theTrade(page), [trade.size, trade.price, trade.stop]);
  await send(theTrade(page));
  await stands(owner, rests(58500), 'the order and the stop that waits for it');

  const change = await anotherPrice(page, trade.price, '58000');
  await reviewed(page, change, ['58000']);
  await send(change);
  await stands(owner, rests(58000), 'one order, at its new price, with its stop');
  const shown = async () => {
    const all = await ordersShown(page);
    return Array.isArray(all) ? all.map((one) => one.price).sort() : all;
  };
  await expect.poll(shown, { timeout: 30_000, message: 'the page shows the order at its new price' }).toEqual(['57000', '58000']);
  await honestAccount(page, owner);

  const off = cancel(page, '58000');
  await reviewed(page, off, ['58000']);
  await send(off);
  await stands(owner, { positions: [], stops: [], orders: [] }, 'nothing rests');
  await expect.poll(() => ordersShown(page), { timeout: 30_000 }).toBe('none');
  await honestAccount(page, owner);
  expect(sameDecimal((await accountShown(page)).free, START), 'all of it is free again').toBe(true);
});

// Catches: an account that can't be read shown as zero or as empty, and a new trade that goes out while nobody knows what is held.
test('an account that can’t be read is never shown as zero or empty, and no new trade leaves', async ({ page }) => {
  test.setTimeout(180_000);
  const trade = { market: 'BTC-PERP', side: 'long', size: '0.01', stop: '58000' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey);
  await honestAccount(page, owner);

  // The person's connection loses these reads, and only these. The page starts again with nothing of them kept.
  let lost = 0;
  await page.route(/\/api\/v1\/venue\/(account-summary|positions|orders\/open)\b/, (route) => {
    lost += 1;
    return route.abort('connectionreset');
  });
  await page.reload();
  await expectFront(page, 'next');
  await expect.poll(() => positionsShown(page), { timeout: 45_000, message: 'the page says that it can’t tell' }).toBe('unknown');
  await expect.poll(() => ordersShown(page), { timeout: 45_000 }).toBe('unknown');
  expect(await accountShown(page)).toEqual({ equity: null, free: null });
  expect(
    Object.keys(await moneyShown(page)).filter((name) => name.startsWith('trading-')),
    'nobody knows what changed',
  ).toEqual([]);
  expect(lost, 'it asked, and got no answer').toBeGreaterThan(0);

  await fillTicket(page, trade);
  expect((await review(theTrade(page))).sends, 'a trade that can’t be checked isn’t reviewed').toBe(false);
  expect(await entries(owner)).toBe(0);
});

// Catches: a lost acknowledgement leading to another short, or a changed exit protecting the wrong side. The happy path only buys.
test('a short survives a lost answer, reload and second tab with one entry, and both exits can move and leave', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const trade = { market: 'BTC-PERP', side: 'short', size: '0.01', stop: '62000', target: '57000' };
  const { privateKey, owner } = await wallet(trade.market);
  // It opens the desk three times and changes the exits three times: 10,360 of the exchange's minute before the close, measured (#17694).
  await openToTrade(page, run.read().listed, privateKey, 15_000);
  await fillTicket(page, trade);
  await reviewed(page, theTrade(page), [trade.size, trade.stop, trade.target]);
  let sent = 0;
  const submitted = '**/api/v1/venue/submit';
  await page.route(submitted, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    // The desk may first set leverage. Lose only the reply to the entry the exchange has recorded.
    if ((await entries(owner)) === 0) return route.fulfill({ response });
    sent++;
    await route.abort('connectionreset');
  });
  await send(theTrade(page));
  const shown = async (tab, stop, target) => {
    const exits = tab.getByRole('button', { name: 'Edit BTC exits', exact: true });
    const row = tab.getByRole('row').filter({ has: exits });
    await expect(row).toContainText('Short', { timeout: 30_000 });
    await expect(row.getByRole('cell').filter({ hasText: /^0\.010*\s*BTC$/ })).toBeVisible();
    const price = (n) => BigInt(n).toLocaleString('en-US');
    await expect(exits).toHaveText((stop ? price(stop) : 'No stop') + ' / ' + (target ? price(target) : 'None'), { timeout: 30_000 });
  };
  const protectedAt = async (stop, target) => {
    const expected = [];
    if (stop) expected.push('stop_loss ' + stop);
    if (target) expected.push('take_profit ' + target);
    await stands(
      owner,
      { positions: ['short 0.01 BTC-PERP'], stops: expected, orders: [] },
      'only the reviewed short and its exits remain',
    );
    for (const order of await record(owner, '/open-orders')) {
      expect(order).toMatchObject({ symbol: trade.market, reduceOnly: true, side: 'buy', trigger: { source: 'mark', state: 'waiting' } });
      expect(toUnits(order.remaining)).toBe(toUnits(trade.size));
    }
  };
  await protectedAt(trade.stop, trade.target);
  await expect(page.getByRole('dialog', { name: /^(Unconfirmed|Receipt|Exchange answered)$/ })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expectFront(page, 'next');
  await shown(page, trade.stop, trade.target);
  const second = await context.newPage();
  try {
    await secondDesk(second, privateKey);
    await shown(second, trade.stop, trade.target);
    await honestAccount(second, owner);
    await protectedAt(trade.stop, trade.target);
    expect(await entries(owner)).toBe(1);
    expect(sent).toBe(1);
  } finally {
    await second.close();
  }
  await page.unroute(submitted);
  // Opening the second tab renews the sign-in. The first can still show its old ticket while it catches up (#17651).
  // Require a successful read begun here, in this tab, before the one press that asks the wallet.
  await page.waitForRequest(
    async (request) => {
      const isRead = (url) => url.pathname === '/api/v1/venue/session' && url.searchParams.get('owner') === owner;
      if (request.method() !== 'GET' || !asksOf(request.url()).some(isRead)) return false;
      const response = await request.response();
      return response !== null && (await answersOf(response)).some(({ url, status }) => isRead(url) && status === 200);
    },
    { timeout: 30_000 },
  );
  // Reload discarded this document’s signing key. The wallet must authorise its replacement.
  await readyToTrade(page);

  for (const [stop, target] of [
    ['61000', '58000'],
    ['61000', ''],
    ['', ''],
  ]) {
    const move = await anotherStop(page, trade.market, stop, target);
    await reviewed(page, move, target ? [stop, target] : []);
    if (!target) await expect(page.getByRole('dialog')).toContainText(/Remove/);
    await send(move);
    await protectedAt(stop, target);
    await windowsAway(page);
    await shown(page, stop, target);
  }
  const close = closeAll(page, trade.market);
  await reviewed(page, close, [trade.size]);
  await send(close);
  await stands(owner, { positions: [], stops: [], orders: [] }, 'the short closed once');
  expect(await entries(owner)).toBe(1);
});
