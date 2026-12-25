// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { chooseMargin, marginOf } from './next-coins.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { hyperliquidForThisFile, sameDecimal } from './venue.mjs';
import {
  allowStops,
  accountShown,
  anotherLeverage,
  anotherPrice,
  anotherStop,
  answer,
  cancel,
  closeAll,
  closeHalf,
  feeShown,
  fillTicket,
  numbersIn,
  openToTrade,
  ordersShown,
  positionsShown,
  readyToTrade,
  reverse,
  review,
  send,
  sidesShown,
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
const { run, exchange, pace, trader, around, quiet, margined } = nextOnHyperliquid('hl', () =>
  hyperliquidForThisFile(test, 'next-hl-venue'),
);

/** The review names these figures, and nothing leaves the browser before Send. Then it is sent, with an impatient second press. */
async function reviewedAndSent(page, one, figures) {
  await allowStops(one);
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

/**
 * With nothing open the figures stand still, so the page and the exchange are the same to the last digit. An account that keeps its
 * dollars for coins apart shows them beside the futures, and the figure on top is both of them with the coins.
 */
async function honestAccount(page, owner) {
  const off = async () => {
    const [top, sides, account] = await Promise.all([accountShown(page), sidesShown(page), exchange.account(owner)]);
    const apart = sides.futures !== null;
    const shown = apart ? { ...top, equity: sides.futures, dollars: sides.dollars } : top;
    const held = apart ? { ...account, dollars: (await exchange.coins(owner, 'PURR')).dollars } : account;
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

  // The exchange takes three permissions from one account. Every walk here is another browser and takes one, so the stops ask for theirs first:
  // behind three browsers it is refused, and the ticket says so. Nothing is ordered by it.
  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, price: under(80), stop: under(60) });
  await allowStops(theTrade(page));
  await exchange.holds(owner, {}, 'the permission alone, and no order');

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop, target });
  await expect.poll(() => feeShown(page), { timeout: 60_000, message: 'the ticket says what the trade costs' }).not.toBeNull();
  const fee = await feeShown(page);
  await reviewedAndSent(page, theTrade(page), [size, stop, target]);
  const exits = (at) => [`stop_loss ${at}`, `take_profit ${target}`];
  await exchange.holds(owner, { positions: [`long ${size} ${SYMBOL}`], exits: exits(stop) }, 'the trade, its stop and its target');
  const opened = (await exchange.fills(owner, began)).filter((one) => one.opens);
  opened.push({ ...opened[0], order: 'duplicate' });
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
  opened.push({ ...opened[0], order: 'duplicate' });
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
  await reviewedAndSent(page, await anotherPrice(page, price, under(70)), [lower]);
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

// Catches: margin that goes in twice, into another trade or as another amount than was reviewed, and a stop that is lost with it.
test('on Hyperliquid’s test network more margin goes into a trade and part of it comes out again', async ({ page }) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt } = await around(SYMBOL);
  const [size, stop] = [halfAt(under(100)), under(90)];
  // A new account there shares its margin, and only a trade with a margin of its own has some to add. The TEST exchange has only that one.
  const shares = exchange.live;
  await margined(privateKey, SYMBOL, 10_000, shares ? 'cross' : 'isolated');
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  await quiet();
  // Half of how a trade stands is typed, and the page has to read the other half: no page has looked at this market before.
  await chooseMargin(page, 'ETH', shares ? 'isolated' : '2x');
  await expect
    .poll(() => exchange.setting(owner, 'ETH'), { timeout: 60_000, message: 'the margin that was typed' })
    .toBe(shares ? '1x isolated' : '2x isolated');
  await quiet();
  await page.goto('/trade/futures');
  await readyToTrade(page);
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop });
  await reviewedAndSent(page, theTrade(page), [size, stop]);
  const stands = { positions: [`long ${size} ${SYMBOL}`], exits: [`stop_loss ${stop}`] };
  await exchange.holds(owner, stands, 'the trade and its stop');
  expect((await exchange.positions(owner)).map((one) => one.marginMode)).toEqual(['isolated']);

  for (const [way, amount, said] of [
    ['add', '3', 'Margin added'],
    ['take', '2', 'Margin taken out'],
  ]) {
    await quiet();
    const was = toUnits(await exchange.behind(owner, SYMBOL)) + 1n;
    const { hold } = await marginOf(page, { coin: 'ETH', way, amount });
    await expect(hold).toBeEnabled({ timeout: 60_000 });
    expect(toUnits(await exchange.behind(owner, SYMBOL)), 'a review moves nothing').toBe(was);
    await hold.click({ delay: 1_200 });
    const moved = async () => fromUnits(toUnits(await exchange.behind(owner, SYMBOL)) - was);
    await expect.poll(moved, { timeout: 60_000, message: 'what was reviewed, once' }).toBe(way === 'add' ? amount : `-${amount}`);
    await expect(page.getByText(said, { exact: true })).toBeVisible({ timeout: 60_000 });
    await exchange.holds(owner, stands, 'the trade and its stop are as they were');
  }

  await quiet();
  await page.goto('/trade/futures');
  await readyToTrade(page);
  await reviewedAndSent(page, closeAll(page, SYMBOL), [size]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await madeAndCost(page, owner, { before, began });
  if (shares) await margined(privateKey, SYMBOL, 10_000, 'cross');
});
