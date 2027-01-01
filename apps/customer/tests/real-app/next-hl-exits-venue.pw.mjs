// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { verify } from './desk.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { honestAccount, madeAndCost, reviewedAndSent } from './next-hl-trade.mjs';
import { hyperliquidForThisFile } from './venue.mjs';
import {
  allowStops,
  anotherTrail,
  cancel,
  closeAll,
  fillTicket,
  openToTrade,
  spreadShown,
  standingStop,
  theTrade,
  ticketLeverage,
} from './next-front.mjs';

// The exits that the exchange itself keeps, so that somebody can sleep while our service is down: a stop that follows the price, several
// targets with a stop behind each part, and a large order in pieces that each bring their own. After each step the exchange is asked what it holds. Every figure is TEST.
const SYMBOL = 'ETH-PERP';
const { run, exchange, pace, trader, around, quiet, somebodyElse } = nextOnHyperliquid('hl-exits', () =>
  hyperliquidForThisFile(test, 'next-hl-exits-venue'),
);

// Catches: a stop that is called a following one and stands still; a trade that is left with none or with two while one takes the other's
// place; and one that can't be taken off because the exchange knows it only by a number.
test('on Hyperliquid’s test network a stop follows the price from the entry on, takes another distance and gives way to a fixed one', async ({
  page,
}) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt } = await around(SYMBOL);
  const [size, stop] = [halfAt(under(100)), under(85)];
  const stands = (exits) => ({ positions: [`long ${size} ${SYMBOL}`], exits: [exits] });
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, price: under(80), stop: under(60) });
  await allowStops(theTrade(page));

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, trail: '5' });
  await reviewedAndSent(page, theTrade(page), [size, '5']);
  await exchange.holds(owner, stands('stop_loss follows 5%'), 'the trade with one stop, which the exchange moves');

  await quiet();
  await reviewedAndSent(page, await anotherTrail(page, SYMBOL, '8'), ['8'], { wider: true });
  await exchange.holds(owner, stands('stop_loss follows 8%'), 'one stop, at its new distance');

  await quiet();
  await reviewedAndSent(page, await standingStop(page, SYMBOL, stop), [stop], { wider: true });
  await exchange.holds(owner, stands(`stop_loss ${stop}`), 'one stop, which stands at its price');

  await quiet();
  await reviewedAndSent(page, closeAll(page, SYMBOL), [size]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await madeAndCost(page, owner, { before, began, exchange });
});

// Catches: an entry whose second part never leaves or leaves twice, a part without its stop, and targets that together close more than the trade.
test('on Hyperliquid’s test network one entry has two targets and a stop behind each part', async ({ page }) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, over, halfAt, twice } = await around(SYMBOL);
  const half = halfAt(under(100));
  const [size, stop, near, far] = [twice(half), under(90), over(110), over(120)];
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);

  await quiet();
  const targets = [near, far].map((at) => ({ at, percent: '50' }));
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop, targets });
  await reviewedAndSent(page, theTrade(page), [size, stop, near, far]);
  const part = (role, at) => `${role} ${at} covers a part`;
  await exchange.holds(
    owner,
    {
      positions: [`long ${size} ${SYMBOL}`],
      exits: [part('stop_loss', stop), part('stop_loss', stop), part('take_profit', near), part('take_profit', far)].sort(),
    },
    'the whole trade, with a stop and a target for each half of it',
  );
  const opened = (await exchange.fills(owner, began)).filter((one) => one.opens);
  expect(new Set(opened.map((one) => one.order)).size, 'two parts, each sent once').toBe(2);
  expect(fromUnits(opened.reduce((n, one) => n + toUnits(one.size), 0n)), 'together they are what was reviewed').toBe(size);

  await quiet();
  await reviewedAndSent(page, closeAll(page, SYMBOL), [size]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await madeAndCost(page, owner, { before, began, exchange });
  await honestAccount(page, owner, exchange);
});

// Catches: a piece that leaves without its stop or twice, and an order that buys back in after somebody closed the whole trade.
test('on Hyperliquid’s test network a large order goes in by pieces, each with its own stop, and ends with the trade', async ({ page }) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt } = await around(SYMBOL);
  const piece = halfAt(under(100));
  const times = (n) => fromUnits(toUnits(piece) * BigInt(n));
  const [size, stop] = [times(10), under(85)];
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  // An order that goes on by itself asks for more than a single one does.
  await verify(page, run.read().person, 'Basic');
  await openToTrade(page, run.read().person, privateKey);

  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop, minutes: 5 });
  // TEST: ten pieces above the exchange's smallest order are worth about 130. At 5× that fits into what each walk may count on
  // (hl-daily-needs.mjs, TRADING_NEEDS). At 3× it took 44, and on 2 January 2027 the wallet held 38.
  await ticketLeverage(page, '5');
  await reviewedAndSent(page, theTrade(page), [size, stop]);
  const pieces = async () => {
    const all = (await exchange.fills(owner, began)).filter((one) => one.opens);
    return new Set(all.map((one) => one.order)).size;
  };
  await expect.poll(pieces, { timeout: 150_000, intervals: [3_000], message: 'three pieces have filled' }).toBe(3);
  await exchange.holds(
    owner,
    { positions: [`long ${times(3)} ${SYMBOL}`], exits: Array(3).fill(`stop_loss ${stop} covers a part`) },
    'three pieces, each once and with its own stop at the exchange',
  );
  await expect(await spreadShown(page, SYMBOL)).toContainText(`/ ${size} filled`);

  await reviewedAndSent(page, closeAll(page, SYMBOL), [times(3)]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  const sent = await pieces();
  const closed = Date.now();
  await expect
    .poll(() => Date.now() - closed, { timeout: 60_000, message: 'longer than the next piece would have waited' })
    .toBeGreaterThan(45_000);
  expect(await pieces(), 'no piece follows a closed trade').toBe(sent);
  await exchange.holds(owner, {}, 'still nothing is open');
  await madeAndCost(page, owner, { before, began, exchange });
});

// External: Hyperliquid keeps the stop beside a waiting entry asleep until all of it has filled, and ends it with the rest. Measured there on
// 1 Jan 2027: the price went through the stop with 84% of the entry filled and nothing was sold.
// Catches: somebody who sleeps with a part of an order open and no stop behind it, while the rest waits or after it was cancelled.
test('on Hyperliquid’s test network the part of a waiting order that filled has its stop, and keeps it when the rest is cancelled', async ({
  page,
}) => {
  test.setTimeout(900_000);
  await pace.ready();
  // Live, a market whose book has room between its two sides: in a full one others would sell to everybody else first.
  const symbol = exchange.live ? 'ATOM-PERP' : SYMBOL;
  const { privateKey, owner } = await trader();
  const other = await somebodyElse();
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);

  await quiet();
  const { under, middle: price, halfAt } = await around(symbol);
  const part = halfAt(price);
  const [size, stop] = [fromUnits(toUnits(part) * 5n), under(85)];
  await fillTicket(page, { market: symbol, side: 'long', size, price, stop });
  await ticketLeverage(page, '3');
  await reviewedAndSent(page, theTrade(page), [size, price, stop]);

  const held = async () => (await exchange.positions(owner)).find((one) => one.symbol === symbol)?.size ?? '0';
  const rests = async () => (await exchange.orders(owner)).some((one) => !one.trigger);
  await expect
    .poll(
      async () => {
        if (toUnits(await held()) >= toUnits(part)) return true;
        await other.sells(symbol, part, price);
        return toUnits(await held()) >= toUnits(part);
      },
      { timeout: 60_000, intervals: [3_000], message: 'a part of the order has filled' },
    )
    .toBe(true);
  /** Stops that are awake now, and whether they are at their price and cover exactly what is held. */
  const covered = async () => {
    const [has, orders] = await Promise.all([held(), exchange.orders(owner)]);
    const awake = orders.filter((one) => one.trigger && !one.waits);
    return {
      held: toUnits(has) > 0n,
      atTheStop: awake.length > 0 && awake.every((one) => one.reduceOnly && toUnits(one.trigger.price) === toUnits(stop)),
      without: fromUnits(toUnits(has) - awake.reduce((n, one) => n + toUnits(one.size), 0n)),
    };
  };
  const all = { held: true, atTheStop: true, without: '0' };
  const looks = { timeout: 60_000, intervals: [1_000, 2_000, 4_000] };
  await expect.poll(covered, { ...looks, message: 'what filled has its stop while the rest waits' }).toEqual(all);

  // Others trade there too. If they took all of it meanwhile, nothing is left to cancel.
  if (await rests()) {
    await quiet();
    await reviewedAndSent(page, cancel(page, price), [price]);
    await expect.poll(rests, { ...looks, message: 'the rest is gone' }).toBe(false);
    await expect.poll(covered, { ...looks, message: 'what filled keeps its stop without the rest' }).toEqual(all);
  } else console.log('others filled the whole order, so its rest was not cancelled this time');

  await quiet();
  await reviewedAndSent(page, closeAll(page, symbol), [await held()]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await other.leaves();
  await madeAndCost(page, owner, { before, began, exchange });
});
