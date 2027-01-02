// World: book, restart
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { afterClosing } from './next-balances.mjs';
import { sameDecimal } from './venue.mjs';
import { wallet, START } from './next-venue.mjs';
import { frontVenue, record, stands, entries, honestAccount, reviewed } from './next-front-checks.mjs';
import {
  accountShown,
  anotherStop,
  answer,
  closeAll,
  closeHalf,
  expectFront,
  expectSignedIn,
  feeShown,
  fillTicket,
  moneyShown,
  openToTrade,
  positionsShown,
  readyToTrade,
  secondDesk,
  send,
  signInThere,
  signOutThere,
  theTrade,
  windowsAway,
} from './next-front.mjs';
import { reviewedAndSent } from './next-hl-trade.mjs';
import { answersOf, asksOf } from './gathered.mjs';

// A page opened in the first 15 seconds after money came sums nothing up until it reads the wallet's list again, up to 20 seconds later.
// So this wallet gets its TEST money first of all, and its sums are opened once that time is over.
let paidIn, paidAt;
const run = frontVenue('front', {
  ready: async () => {
    paidIn = await wallet('ETH-PERP');
    paidAt = Date.now();
  },
});
const told = () => expect.poll(() => Date.now() - paidAt, { timeout: 20_000, intervals: [250] }).toBeGreaterThan(16_000);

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

/** Opens a long at market with its stop, from the ticket to the exchange's yes. */
async function open(page, owner, { market, size, stop }) {
  await fillTicket(page, { market, side: 'long', size, stop });
  await reviewed(page, theTrade(page), [size, stop]);
  await send(theTrade(page));
  const { result, words } = await answer(theTrade(page));
  expect(result, words).toBe('accepted');
  await stands(owner, { positions: [`long ${size} ${market}`], stops: [`stop_loss ${stop}`], orders: [] }, 'the trade and its stop');
}

// Catches: a person who can't get in, a browser that still remembers the app before this one and gets anything else, and a sign-out that leaves
// somebody signed in. The unit tests of the door never load the built page.
test('whoever signs in gets the app, stays signed in there, and signs out for good', async ({ page }) => {
  test.setTimeout(150_000);
  const { listed, other } = run.read();
  const signedIn = async () => (await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt');

  await signIn(page, other, '/home');
  await expectFront(page, 'next');
  await expectSignedIn(page, other);
  // What a browser kept from the app before this one decides nothing.
  await page.evaluate(() => {
    localStorage.removeItem('intafaced.front.v1');
    sessionStorage.setItem('intafaced.front.could-not-open', String(Date.now()));
  });
  await page.reload();
  await expectFront(page, 'next');
  await expectSignedIn(page, other);
  expect(await signedIn()).toBe(true);

  await signOutThere(page);
  await expectFront(page, 'next');
  await expect.poll(signedIn, { timeout: 30_000, message: 'the sign-in is gone from this browser' }).toBe(false);
  await page.reload();
  await expectFront(page, 'next');
  // Somebody else who signs in there gets their own page, and nothing of the person before them.
  await page.goto('/login?redirect=/home');
  await signInThere(page, listed);
  await expectFront(page, 'next');
  await expectSignedIn(page, listed);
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
  const { privateKey, owner } = paidIn;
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
  await told();
  await honestMoney(page, owner);
});

test('probe: the walk waits for a lost answer', async ({ page }) => {
  test.setTimeout(300_000);
  const trade = { market: 'BTC-PERP', side: 'short', size: '0.01', stop: '62000', target: '57000' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey, 15_000);
  await fillTicket(page, trade);
  let lost = 0;
  await page.route('**/api/v1/venue/submit', async (route) => {
    const response = await route.fetch();
    if ((await entries(owner)) === 0) return route.fulfill({ response });
    lost++;
    await route.abort('connectionreset');
  });
  await reviewedAndSent(page, theTrade(page), [trade.size, trade.stop, trade.target]);
  expect(lost).toBeGreaterThan(0);
  expect(await entries(owner)).toBe(1);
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
    await expect(exits).toHaveText((stop ? price(stop) : 'No stop loss') + ' / ' + (target ? price(target) : 'None'), { timeout: 30_000 });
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
      return response !== null && (await answersOf(response)).some(({ url, status }) => isRead(url) && (status === 200 || status === 304));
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
