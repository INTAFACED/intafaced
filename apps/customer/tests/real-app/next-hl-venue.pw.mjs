// World: book, gates, restart, stack
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signIn, signUp } from './desk.mjs';
import { api, fromUnits, journeyState, restartService, signOutBrowser, toUnits } from './stack.mjs';
import { exchangeOf } from './next-exchange.mjs';
import { onPriceRule, upToLot } from './signing-walk.mjs';
import { FRONT, wallet } from './next-venue.mjs';
import { hyperliquidForThisFile, sameDecimal, testVenue, venueMinutePassed, venuePace, venueRecord } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import {
  accountShown,
  anotherLeverage,
  anotherPrice,
  anotherStop,
  answer,
  cancel,
  closeAll,
  closeHalf,
  expectFront,
  feeShown,
  fillTicket,
  numbersIn,
  openToTrade,
  ordersShown,
  positionsShown,
  reverse,
  review,
  send,
  theTrade,
} from './next-front.mjs';

// The new front (apps/customer/src/next) on Hyperliquid's own test network, once a day: what a person can do with a trade, and after
// each step the exchange itself is asked what it holds (next-exchange.mjs). Every other walk of the new front runs on an exchange
// that we wrote, so only this one shows that it works on the exchange it is made for.
//
// The daily run on main (.github/workflows/hl-venue-daily.yml) runs it live, with the funded TEST wallet. It keeps no recording: its
// proof is what the exchange says today. In a pull request it runs on the TEST exchange, which then takes orders as Hyperliquid does.
// Every price comes from the exchange's own book, and every size from its own lot. Every figure is TEST.
const SYMBOL = 'ETH-PERP';
/** TEST: what a trade is worth in USDC. Its half is still above the exchange's smallest order (10). */
const HALF_WORTH = '13';
const SCALE = toUnits('1');
const AS_HYPERLIQUID = { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20 };
const run = journeyState(`next-hl-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
/** Before the exchange's own switch, so it runs while that is still on: the funded wallet holds nothing into the next file. */
test.afterAll(async () => {
  test.setTimeout(180_000);
  if (venue.key) {
    const key = privateKeyToAccount(venue.key);
    await clear(key);
    await endPermissions(key);
  }
  await restartService('identity', { ...venue.settings, [FRONT]: undefined });
});
const venue = hyperliquidForThisFile(test, 'next-hl-venue');
const exchange = exchangeOf(venue.kind);
const pace = venuePace(test, venue);

/** TEST setup: one person, whose account is on the server's list for the new front. */
test.beforeAll(async ({ browser }) => {
  test.setTimeout(420_000);
  if (!(process.env.JOURNEY_RUN_ID && run.read().person)) {
    const page = await browser.newPage();
    try {
      const person = await signUp(page, 'nexthl', { landing: '/verification' });
      run.reset({ person: { ...person, userId: (await api(person)).userId } });
      await signOutBrowser(page.context());
    } finally {
      await page.close();
    }
  }
  if (!exchange.live) {
    expect((await testVenue('/test/switches', AS_HYPERLIQUID)).body).toMatchObject(AS_HYPERLIQUID);
    // The desk opens on BTC and asks for permission there, so that market looks at the mark price as well.
    for (const symbol of ['BTC-PERP', SYMBOL])
      expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
    await restartService('trade', venue.settings);
  }
  // The wallet's connection to the account lasts the whole walk, as it does for a person on the beta.
  await restartService('protocol', { ...venue.settings, LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: '3600' });
  await restartService('identity', { ...venue.settings, [FRONT]: run.read().person.userId });
  if (!exchange.live) return;
  await endPermissions(privateKeyToAccount(venue.key));
  const page = await browser.newPage();
  try {
    await deskOnceRead(page);
  } finally {
    await page.close();
  }
});

/** Nothing of an earlier run is left: a run that was cut off can leave an order or a position on the funded wallet. */
async function clear(key) {
  const owner = key.address.toLowerCase();
  const at = await venueNow();
  const left = (await exchange.orders(owner)).filter((one) => !one.waits);
  for (const { symbol, cloid } of left) {
    expect(cloid, `an order on ${symbol} carries the id it was sent with`).toBeTruthy();
    await signedOnVenue(at, key, { kind: 'cancel_orders', orders: [{ symbol, venueClientOrderId: cloid }] });
  }
  for (const { symbol, side, size } of await exchange.positions(owner)) {
    const { tickSize } = await listed(symbol);
    const { bid, ask } = await best(symbol);
    const long = side === 'long';
    await signedOnVenue(at, key, {
      kind: 'place_order',
      symbol,
      side: long ? 'sell' : 'buy',
      type: 'market',
      timeInForce: 'IOC',
      amount: size,
      price: onPriceRule((toUnits(long ? bid : ask) * (long ? 95n : 105n)) / 100n, tickSize, !long),
      reduceOnly: true,
      clientOrderKey: `test-clear:${owner}:${symbol}:${Date.now()}`,
      builderFee: null,
    });
  }
  await exchange.holds(owner, {}, 'nothing of an earlier run is left on this wallet');
}

/**
 * Every file of the daily run lets a new key act for this wallet, and the exchange takes three at a time: the stops would find no place.
 * Before and after the whole file, never between two walks: the person of this file gives each permission once and keeps it.
 */
async function endPermissions(key) {
  const at = await venueNow();
  for (const agentAddress of await exchange.permissions(key.address.toLowerCase())) {
    await signedOnVenue(at, key, { kind: 'revoke_agent', agentAddress });
    // It takes some seconds to end one, and refuses every other until then. Nothing it answers says when that is over.
    const ended = Date.now();
    await expect
      .poll(() => Date.now() - ended, { timeout: 20_000, message: 'the exchange has ended that permission' })
      .toBeGreaterThan(9_000);
  }
}

/**
 * Live, the desk opened once and left until it asks nothing new, as `recordPerpDesk` does for today's desk: a server that just started
 * reads the history of every market in the list, which is most of what one address may ask in a minute. People meet one that runs.
 */
async function deskOnceRead(page) {
  let newest = Date.now();
  const asked = new Set();
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    const read = `${pathname}${search.replace(/\d{10,}|\d{4}-\d\d-\d\dT[^&]*/g, '')}`;
    if (!pathname.startsWith('/api/v1/venue/') || asked.has(read)) return;
    asked.add(read);
    newest = Date.now();
  });
  await signIn(page, run.read().person, '/verification');
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
  await expect
    .poll(() => Date.now() - newest, { timeout: 120_000, message: 'the desk has asked the exchange all it asks' })
    .toBeGreaterThan(12_000);
}

/** Who trades: live the funded TEST wallet, whose key is never written down, else a new one with TEST money. */
async function trader() {
  if (!venue.key) return wallet(SYMBOL);
  const key = privateKeyToAccount(venue.key);
  await clear(key);
  return { privateKey: venue.key, owner: key.address.toLowerCase() };
}
const anyone = `0x${'0'.repeat(39)}1`;
const listed = async (symbol) => (await venueRecord(anyone, '/markets')).value.find((one) => one.symbol === symbol);
const best = async (symbol) => (await venueRecord(anyone, '/best-prices', { symbol })).value;

/** Prices around the book of now, on the exchange's own steps, and a size whose half can be traded too. */
async function around(symbol) {
  const { tickSize, lotSize } = await listed(symbol);
  const { bid, ask } = await best(symbol);
  expect(bid !== null && ask !== null, `the exchange has a two-sided book on ${symbol}`).toBe(true);
  const at = (from, percent) => onPriceRule((toUnits(from) * BigInt(percent)) / 100n, tickSize, percent > 100);
  return {
    under: (percent) => at(bid, percent),
    over: (percent) => at(ask, percent),
    halfAt: (price) => upToLot((toUnits(HALF_WORTH) * SCALE) / toUnits(price), lotSize),
    twice: (size) => fromUnits(toUnits(size) * 2n),
  };
}

/** Live, a desk and what it reads after an order spend most of what one address may ask the exchange in a minute. */
const quiet = async () => {
  if (exchange.live) await venueMinutePassed(Date.now());
};

/** The review names these figures, and nothing leaves the browser before Send. Then it is sent, with an impatient second press. */
async function reviewedAndSent(page, one, figures) {
  const sent = [];
  const watch = (request) => new URL(request.url()).pathname === '/api/v1/venue/submit' && sent.push(request.url());
  page.on('request', watch);
  const { sends, words } = await review(one);
  page.off('request', watch);
  expect(sends, `reviewed: ${words}`).toBe(true);
  const named = numbersIn(words);
  for (const figure of figures)
    expect(
      named.some((said) => sameDecimal(said, figure)),
      `the review names ${figure}: ${words}`,
    ).toBe(true);
  expect(sent, 'a review sends nothing').toEqual([]);
  await send(one);
  const { result, words: said } = await answer(one);
  expect(result, said).toBe('accepted');
}

/** With nothing open the figures stand still, so the page and the exchange are the same to the last digit. */
async function honestAccount(page, owner) {
  const off = async () => {
    const [shown, held] = await Promise.all([accountShown(page), exchange.account(owner)]);
    return Object.entries(held).flatMap(([name, value]) =>
      shown[name] !== null && sameDecimal(shown[name], value) ? [] : [`${name} ${shown[name]}, at the exchange ${value}`],
    );
  };
  await expect.poll(off, { timeout: 90_000, message: 'the account on the page is the one at the exchange' }).toEqual([]);
}
async function honestPosition(page, owner, stop) {
  const off = async () => {
    const [shown, [held]] = await Promise.all([positionsShown(page), exchange.positions(owner)]);
    if (!Array.isArray(shown) || shown.length !== 1 || !held) return { shown, held };
    const [one] = shown;
    if (one.market !== held.symbol || one.side !== held.side) return { shown, held };
    return Object.entries({ size: held.size, entry: held.entry, stop }).flatMap(([name, value]) =>
      one[name] !== null && sameDecimal(one[name], value) ? [] : [`${name} ${one[name]}, at the exchange ${value}`],
    );
  };
  await expect.poll(off, { timeout: 90_000, message: 'the position on the page is the one at the exchange' }).toEqual([]);
}

/** All of it is closed: the account changed by what its fills made and cost, to the last digit, and the page says the same. */
async function madeAndCost(page, owner, { before, began }) {
  await expect.poll(() => positionsShown(page), { timeout: 90_000 }).toBe('none');
  const made = await exchange.made(owner, began);
  const after = await exchange.account(owner);
  expect(toUnits(after.equity) - toUnits(before.equity), 'the account changed by what its fills made and cost').toBe(made);
  await honestAccount(page, owner);
}
/** One stop price stands behind all of the position, in one order or in several. Answers that price. */
async function stoppedWhole(owner, trade) {
  let at = null;
  const held = async () => {
    const [positions, orders] = await Promise.all([exchange.positions(owner), exchange.orders(owner)]);
    const prices = [...new Set(orders.map((one) => one.trigger && fromUnits(toUnits(one.trigger.price))))];
    at = prices[0] ?? null;
    return {
      positions: positions.map((one) => `${one.side} ${fromUnits(toUnits(one.size))} ${one.symbol}`),
      stops: orders.every((one) => one.trigger?.role === 'stop_loss' && one.reduceOnly && !one.waits) && prices.length === 1,
      covered: fromUnits(orders.reduce((n, one) => n + toUnits(one.size), 0n)),
    };
  };
  await expect
    .poll(held, { message: `${trade} with one stop behind all of it`, timeout: 60_000, intervals: [1_000, 2_000, 4_000] })
    .toEqual({ positions: [trade], stops: true, covered: trade.split(' ')[1] });
  return at;
}

// Catches: a trade that works on the exchange we wrote and not on the real one. That is an order it refuses, sends twice or sends
// without its stop; a stop that is lost when it moves or when half is closed; and an amount that the page shows other than it is.
test('on Hyperliquid’s test network a long opens with its stop and target, the stop moves, half closes, and all of it closes', async ({
  page,
}) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, over, halfAt, twice } = await around(SYMBOL);
  const half = halfAt(under(100));
  const [size, stop, target, nearer] = [twice(half), under(90), over(120), under(93)];
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  await honestAccount(page, owner);

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop, target });
  await expect.poll(() => feeShown(page), { timeout: 60_000, message: 'the ticket says what the trade costs' }).not.toBeNull();
  const fee = await feeShown(page);
  await reviewedAndSent(page, theTrade(page), [size, stop, target]);
  const exits = (at) => [`stop_loss ${at}`, `take_profit ${target}`];
  await exchange.holds(owner, { positions: [`long ${size} ${SYMBOL}`], exits: exits(stop) }, 'the trade, its stop and its target');
  const opened = (await exchange.fills(owner, began)).filter((one) => one.opens);
  expect(new Set(opened.map((one) => one.order)).size, 'two presses on Send are one order').toBe(1);
  expect(sameDecimal(fromUnits(opened.reduce((n, one) => n + toUnits(one.size), 0n)), size), 'it is the size that was reviewed').toBe(true);
  const paid = opened.reduce((n, one) => n + toUnits(one.fee), 0n);
  expect(paid > 0n, 'the exchange took a fee').toBe(true);
  expect(toUnits(fee) >= paid, `the ticket said ${fee}, and ${fromUnits(paid)} was taken`).toBe(true);
  await honestPosition(page, owner, stop);

  await quiet();
  const move = await anotherStop(page, SYMBOL, nearer);
  await reviewedAndSent(page, move, [nearer]);
  await exchange.holds(owner, { positions: [`long ${size} ${SYMBOL}`], exits: exits(nearer) }, 'one stop, at its new price');
  await honestPosition(page, owner, nearer);

  await quiet();
  await reviewedAndSent(page, closeHalf(page, SYMBOL), [half]);
  await exchange.holds(owner, { positions: [`long ${half} ${SYMBOL}`], exits: exits(nearer) }, 'half is left, with its stop and target');
  await honestPosition(page, owner, nearer);

  await quiet();
  await reviewedAndSent(page, closeAll(page, SYMBOL), [half]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await madeAndCost(page, owner, { before, began });
});

// Catches: more leverage than was reviewed; a second order that takes the place of the first or leaves its part without a stop; and a
// reversal that closes without opening, opens twice, or leaves the old side's stop behind the new one.
test('on Hyperliquid’s test network a short takes another leverage, grows, turns into a long of its size and closes', async ({ page }) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, over, halfAt, twice } = await around(SYMBOL);
  const part = halfAt(under(100));
  const [size, stop] = [twice(part), over(110)];
  const all = fromUnits(toUnits(size) + toUnits(part));
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'short', size, stop });
  await reviewedAndSent(page, theTrade(page), [size, stop]);
  await exchange.holds(owner, { positions: [`short ${size} ${SYMBOL}`], exits: [`stop_loss ${stop}`] }, 'the short and its stop');
  await honestPosition(page, owner, stop);

  await quiet();
  const leverageNow = async () => (await exchange.positions(owner)).map((one) => one.leverage);
  const leverage = (await leverageNow())[0] === 7 ? 6 : 7;
  await reviewedAndSent(page, await anotherLeverage(page, SYMBOL, leverage), [String(leverage)]);
  await expect.poll(leverageNow, { timeout: 60_000, message: 'the leverage that was reviewed' }).toEqual([leverage]);
  await exchange.holds(owner, { positions: [`short ${size} ${SYMBOL}`], exits: [`stop_loss ${stop}`] }, 'nothing else changed');

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'short', size: part, stop });
  await reviewedAndSent(page, theTrade(page), [part, stop]);
  expect(await stoppedWhole(owner, `short ${all} ${SYMBOL}`), 'the stop that was reviewed').toBe(stop);
  await honestPosition(page, owner, stop);

  await quiet();
  await reviewedAndSent(page, reverse(page, SYMBOL), []);
  const turned = await stoppedWhole(owner, `long ${all} ${SYMBOL}`);
  expect(toUnits(turned) < toUnits(under(100)), `the long has its stop below it, at ${turned}`).toBe(true);
  await honestPosition(page, owner, turned);

  await quiet();
  await reviewedAndSent(page, closeAll(page, SYMBOL), [all]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  const opened = (await exchange.fills(owner, began)).filter((one) => one.opens);
  expect(new Set(opened.map((one) => one.order)).size, 'the short, its second part and the long are three orders').toBe(3);
  await madeAndCost(page, owner, { before, began });
});

// Catches: a changed order that rests twice, at its old price or without its stop, and a cancel that leaves something resting.
test('on Hyperliquid’s test network an order that waits gets another price and keeps its stop, and a cancel takes both away', async ({
  page,
}) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt } = await around(SYMBOL);
  const [price, lower, stop] = [under(80), under(75), under(60)];
  const size = halfAt(lower);
  const rests = (at) => ({ exits: [`stop_loss ${stop} waits`], orders: [`buy ${size} at ${at}`] });
  await quiet();
  await openToTrade(page, run.read().person, privateKey);

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, price, stop });
  await reviewedAndSent(page, theTrade(page), [size, price, stop]);
  await exchange.holds(owner, rests(price), 'the order and the stop that waits for it');

  await quiet();
  await reviewedAndSent(page, await anotherPrice(page, price, lower), [lower]);
  await exchange.holds(owner, rests(lower), 'one order, at its new price, with its stop');
  const shown = async () => {
    const all = await ordersShown(page);
    return Array.isArray(all) ? all.map((one) => fromUnits(toUnits(one.price))).sort() : all;
  };
  await expect.poll(shown, { timeout: 90_000, message: 'the page shows the order at its new price' }).toEqual([stop, lower].sort());

  await quiet();
  await reviewedAndSent(page, cancel(page, lower), [lower]);
  await exchange.holds(owner, {}, 'nothing rests');
  await expect.poll(() => ordersShown(page), { timeout: 90_000 }).toBe('none');
  await honestAccount(page, owner);
});
