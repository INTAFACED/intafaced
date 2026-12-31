import { createHash } from 'node:crypto';
import { SCALE, div, formatAmount, max, mul, parseAmount, sum, type Amount } from '@intafaced/money-math';
import type { Size } from '@intafaced/strategy-lab-contract';
import { SMALLEST_USD } from '../format/check.js';
import { HUNDRED, approx, iso, need, roundDown, type Candle } from '../fx.js';
import { entryAt, feeOf, fillAt, sizeFor, stopPriceOf, type Costs, type EngineResult, type Fill } from './run.js';
import { startsOf, type Starts } from './starts.js';
import { ENOUGH_TRADES, dollars, shown } from './trust.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ENOUGH_CANDLES = 100;
/** Fewer of long tests, to bound the work. More would not say more: that the test is only one series is by far the larger error. */
const historiesOf = (candles: number): number => Math.max(500, Math.min(1_000, Math.floor(5_000_000 / candles)));

/** Every fall and loss here is a positive number. Percent is of the start money, unless it says otherwise. */
export interface Lost {
  readonly usd: string;
  readonly percent: string;
}

/** What happened in shuffled histories. Statistics worked out with ordinary numbers and rounded to cents: never book these. */
export interface Shuffled {
  readonly histories: number;
  readonly candles: number;
  /** In 1 of 2, 1 of 20 and 1 of 100 histories the deepest fall was this or more. Percent of the high it fell from. */
  readonly oneIn2: Lost;
  readonly oneIn20: Lost;
  readonly oneIn100: Lost;
  readonly endedBelowStartPercent: string;
}

export interface Loss {
  /** What the test itself saw, at candle closes. */
  readonly seen: {
    /** The most dollars and the largest percentage under an earlier high. With a changing amount of money these can be two falls. */
    readonly deepestFall: Lost;
    /** From a high until the money was back there, or until the test ended. */
    readonly longestUnderMs: number;
    readonly stillUnder: boolean;
    /** null: no trade lost. */
    readonly worstTrade: Lost | null;
    readonly longestLosingRow: { readonly trades: number; readonly usd: string };
    /** The UTC day on which the money stood most dollars below what it was when that day began, in percent of that. null: it never did. */
    readonly worstDay: (Lost & { readonly day: string }) | null;
  };
  /** The first trade, with the start money: every cost of going in and out, but no funding. null: the lab would not send it. */
  readonly oneTrade: {
    /** Short if the test sold short or made no trade: a short can lose the most. */
    readonly side: 'long' | 'short';
    readonly usd: string;
    readonly atStop: Lost;
    /** How far the worst open was past the stop of a trade begun at any earlier open, in percent of its entry price. 0: none was. */
    readonly gapPercent: string;
    readonly atGap: Lost;
    /** The price jumps this many times the stop distance before the stop order is filled. */
    readonly atTwice: Lost;
    readonly atFiveTimes: Lost;
  } | null;
  /** null: too little to tell. */
  readonly wholeTest: Shuffled | null;
  /** null: too little to tell, or the test is shorter than that. */
  readonly days30: Shuffled | null;
  readonly starts: Starts | null;
  readonly says: readonly string[];
}

export interface LossInput {
  readonly result: EngineResult;
  readonly start: Amount;
  /** As given to the engine. Those that only warmed the signal up are left out here. */
  readonly bars: readonly Candle[];
  readonly spanMs: number;
  readonly stopPercent: Amount;
  readonly size: Size;
  readonly costs: Costs;
}

function seenIn({ trades, equity }: EngineResult, start: Amount, spanMs: number): Loss['seen'] {
  let [top, usd, percent] = [start, 0n, 0n];
  // Counted in candles; -1 is the start of the test.
  let [topAt, longest, stillUnder] = [-1, 0, false];
  equity.forEach(({ money }, i) => {
    const under = money < top;
    if ((under || i - topAt > 1) && i - topAt > longest) [longest, stillUnder] = [i - topAt, under];
    if (!under) [top, topAt, stillUnder] = [money, i, false];
    usd = max(usd, top - money);
    percent = max(percent, div(mul(top - money, HUNDRED), top));
  });
  let row = { trades: 0, cost: 0n };
  let longestRow = row;
  for (const { net } of trades) {
    row = net < 0n ? { trades: row.trades + 1, cost: row.cost - net } : { trades: 0, cost: 0n };
    if (row.trades > longestRow.trades || (row.trades === longestRow.trades && row.cost > longestRow.cost)) longestRow = row;
  }
  const worst = trades.reduce((m, t) => max(m, -t.net), 0n);
  return {
    deepestFall: { usd: formatAmount(usd), percent: formatAmount(percent) },
    longestUnderMs: longest * spanMs,
    stillUnder,
    worstTrade: worst === 0n ? null : lost(worst, start),
    longestLosingRow: { trades: longestRow.trades, usd: formatAmount(longestRow.cost) },
    worstDay: worstDayIn(equity, start),
  };
}

/** `t` is when a candle opened, so one that closes at midnight belongs to the day it ends. */
function worstDayIn(equity: EngineResult['equity'], start: Amount): Loss['seen']['worstDay'] {
  let [day, began, before] = [-1, start, start];
  let worst = { usd: 0n, began: start, day };
  for (const { t, money } of equity) {
    const on = Math.floor(t / DAY);
    if (on !== day) [day, began] = [on, before];
    if (began - money > worst.usd) worst = { usd: began - money, began, day };
    before = money;
  }
  return worst.usd === 0n ? null : { ...lost(worst.usd, worst.began), day: iso(worst.day * DAY) };
}

const lost = (usd: Amount, start: Amount): Lost => ({ usd: formatAmount(usd), percent: formatAmount(div(mul(usd, HUNDRED), start)) });

/** How far the price had run against a trade at an open, beyond its stop: the worst case over a trade begun at every open, whether or not the strategy did. */
function worstGap(bars: readonly Candle[], long: boolean, stopPercent: Amount): Amount {
  // Entry prices whose stop has not been hit, sorted so that the next one to be hit is last. A short is the same with the sign turned.
  const waiting: Amount[] = [];
  let worst = 0n;
  for (const b of bars) {
    const entry = long ? b.o : -b.o;
    const next = waiting.at(-1);
    if (next !== undefined) worst = max(worst, div(mul(next - entry, HUNDRED), long ? next : -next) - stopPercent);
    let [low, high] = [0, waiting.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (need(waiting[middle]) < entry) low = middle + 1;
      else high = middle;
    }
    waiting.splice(low, 0, entry);
    const hit = (e: Amount): boolean => (long ? b.l <= stopPriceOf(e, true, stopPercent) : b.h >= stopPriceOf(-e, false, stopPercent));
    while (waiting.length > 0 && hit(need(waiting.at(-1)))) waiting.pop();
  }
  // Rounded down, so that an open exactly at the stop is not a gap of 1e-18.
  return roundDown(worst, 6);
}

/** The first entry as the engine would book it at a price of $1, or why it would not. */
function firstEntry({ result: { trades }, start, size, costs }: LossInput, long: boolean): Fill | { readonly why: string } {
  // The delay costs something only at the entry. How much depends on the candle, so it is the average of what the tested trades paid.
  const bought = sum(trades.map((t) => mul(t.entry.size, t.entry.base)));
  const late = bought === 0n ? 0n : div(sum(trades.map((t) => t.entry.delay)), bought, 'ceil');
  const order = sizeFor({ size, money: start, close: SCALE, decimals: 18 });
  if ('why' in order) return order;
  return (
    entryAt({ at: 0, buy: long, size: order.size, base: SCALE, delayMove: late, costs, money: start, decimals: 18 }) ?? {
      why: 'with its costs it is under the smallest order the venue takes, $10',
    }
  );
}
/** What that trade loses when it ends with `percent` against it. */
function lossAt({ entry, long, costs }: { entry: Fill; long: boolean; costs: Costs }, percent: Amount): Amount {
  const exit = fillAt({ at: 0, buy: !long, size: entry.size, base: max(stopPriceOf(SCALE, long, percent), 0n), delayMove: 0n, costs });
  return feeOf(entry) + feeOf(exit) - entry.cash - exit.cash;
}

/** The same numbers every time for the same seed (mulberry32). */
export function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface Cards {
  readonly start: number;
  /** Per candle, what the money did: a share of it if it `compounds`, dollars if not. */
  readonly changes: Float64Array;
  readonly compounds: boolean;
  /** Per candle, 1 if a trade was begun in it. With less money than `least` it would not have been. */
  readonly begins: Uint8Array;
  readonly least: number;
  /** Average length of a block. 1: every candle by itself. */
  readonly block: number;
  readonly seed: number;
}

/**
 * The stationary bootstrap of Politis and Romano (1994): a history is made of pieces of the test, each from a random place and of a random
 * length, so days that were bad together stay together. The end of the test runs on into its start.
 */
export async function shuffle({ start, changes, compounds, begins, least, block, seed }: Cards, candles: number): Promise<Shuffled> {
  const roll = dice(seed);
  const histories = historiesOf(candles);
  const pause = Math.ceil(250_000 / candles);
  const usd = new Float64Array(histories);
  const share = new Float64Array(histories);
  let below = 0;
  for (let h = 0; h < histories; h += 1) {
    // About every 5 ms, so that it holds up nobody else's request.
    if (h % pause === pause - 1) await new Promise((resolve) => setImmediate(resolve));
    let [money, top, deepUsd, deepShare] = [start, start, 0, 0];
    let [i, left] = [0, 0];
    for (let k = 0; k < candles && money > 0; k += 1) {
      const fresh = left === 0;
      if (fresh) {
        i = Math.floor(roll() * changes.length);
        left = block <= 1 ? 1 : 1 + Math.floor(Math.log(1 - roll()) / Math.log(1 - 1 / block));
      } else i = i + 1 === changes.length ? 0 : i + 1;
      left -= 1;
      // `sizeFor` refuses an order the money does not cover. Then nothing is traded any more and the money stays what it is.
      if (money < least && (fresh || begins[i] === 1)) break;
      const change = need(changes[i]);
      money = Math.max(0, compounds ? money * (1 + change) : money + change);
      if (money > top) top = money;
      else {
        if (top - money > deepUsd) deepUsd = top - money;
        if (top - money > deepShare * top) deepShare = 1 - money / top;
      }
    }
    usd[h] = deepUsd;
    share[h] = deepShare;
    if (money < start) below += 1;
  }
  usd.sort();
  share.sort();
  // Cents, and more digits where cents would say 0 of something that is not 0.
  const text = (x: number): string => x.toFixed(x > 1e-9 && x < 0.005 ? Math.ceil(-Math.log10(x)) : 2);
  const oneIn = (n: number): Lost => {
    const at = histories - 1 - Math.floor(histories / n);
    return { usd: text(need(usd[at])), percent: text(100 * need(share[at])) };
  };
  return {
    histories,
    candles,
    oneIn2: oneIn(2),
    oneIn20: oneIn(20),
    oneIn100: oneIn(100),
    endedBelowStartPercent: ((100 * below) / histories).toFixed(1),
  };
}

/**
 * Candles are shuffled, not trades: a trade only shows what it ended with, not how deep it was under water before that, and a horizon in
 * days needs the days without a trade too.
 */
function cardsOf({ result, start, size }: LossInput): Cards {
  const { equity, trades } = result;
  const compounds = 'percentOfMoney' in size;
  const money = [start, ...equity.map((e) => e.money)].map(approx);
  const begun = new Set(trades.map((t) => t.entry.at));
  return {
    start: approx(start),
    // An order of a share of the money grows and shrinks with it. An order of fixed dollars moves the same dollars at any amount.
    changes: Float64Array.from(equity, (_, i) => {
      const [before, now] = [need(money[i]), need(money[i + 1])];
      return compounds ? (before > 0 ? now / before - 1 : 0) : now - before;
    }),
    compounds,
    begins: Uint8Array.from(equity, (e) => (begun.has(e.t) ? 1 : 0)),
    least: approx('usd' in size ? parseAmount(size.usd) : div(mul(SMALLEST_USD, HUNDRED), parseAmount(size.percentOfMoney))),
    // Longer than the usual cube root, because bad times last; and long enough for a whole trade with the wait before it.
    block: Math.max(Math.sqrt(equity.length), equity.length / trades.length),
    seed: createHash('sha256').update(money.join()).digest().readInt32LE(),
  };
}

const timeOf = (ms: number): string =>
  ms < 2 * HOUR ? `${Math.round(ms / 60_000)} minutes` : ms < 2 * DAY ? `${Math.round(ms / HOUR)} hours` : `${Math.round(ms / DAY)} days`;
const usd = (x: string): string => dollars(parseAmount(x));
const text = (l: Lost): string => `${usd(l.usd)} (${shown(parseAmount(l.percent))}%)`;

/** How much can be lost: what the test saw, what one trade can lose, what other orders of the same days could have done, and what nobody can know. */
export async function lossOf(input: LossInput): Promise<Loss> {
  const { result, start, spanMs, stopPercent, costs } = input;
  const { trades, equity } = result;
  const seen = seenIn(result, start, spanMs);

  const long = trades.length > 0 && trades.every((t) => t.long);
  const order = firstEntry(input, long);
  let oneTrade: Loss['oneTrade'] = null;
  if ('size' in order) {
    const gap = worstGap(input.bars.slice(input.bars.length - equity.length), long, stopPercent);
    const at = (percent: Amount): Lost => lost(lossAt({ entry: order, long, costs }, percent), start);
    oneTrade = {
      side: long ? 'long' : 'short',
      usd: formatAmount(order.size),
      atStop: at(stopPercent),
      gapPercent: formatAmount(gap),
      atGap: at(stopPercent + gap),
      atTwice: at(2n * stopPercent),
      atFiveTimes: at(5n * stopPercent),
    };
  }

  const enough = trades.length >= ENOUGH_TRADES && equity.length >= ENOUGH_CANDLES;
  const month = Math.round((30 * DAY) / spanMs);
  const cards = enough ? cardsOf(input) : null;
  const wholeTest = cards && (await shuffle(cards, equity.length));
  const days30 = cards && equity.length >= month ? await shuffle(cards, month) : null;

  const { deepestFall: fall, longestLosingRow: row, worstTrade } = seen;
  const says = [
    `${
      fall.usd === '0'
        ? 'Whenever a candle closed, the money was never below an earlier high.'
        : `Measured whenever a candle closed, the money was up to ${usd(fall.usd)}, or up to ${shown(parseAmount(fall.percent))}%, below an earlier high. The longest it stayed below one was ${timeOf(seen.longestUnderMs)}${seen.stillUnder ? ', and at the end it still was' : ''}.`
    } ${
      worstTrade === null
        ? 'No single trade lost money.'
        : `The worst trade lost ${text(worstTrade)}. ${row.trades === 1 ? 'It never lost twice in a row' : `At worst it lost ${row.trades} times in a row, ${usd(row.usd)} together`}.`
    }`,
    ...('why' in order ? [`With this money the lab would not send the first order: ${order.why}.`] : []),
    ...(oneTrade === null
      ? []
      : [
          `A first trade of ${usd(oneTrade.usd)} that ends right at its stop loses about ${text(oneTrade.atStop)}, with the costs of buying and selling.`,
          `But a price can jump past the stop, and then you lose more. ${
            oneTrade.gapPercent === '0'
              ? 'That did not happen in these days.'
              : `The worst jump in these days went ${shown(parseAmount(oneTrade.gapPercent))}% past it, which would have cost ${text(oneTrade.atGap)}.`
          } A jump twice as far as the stop costs ${text(oneTrade.atTwice)}, five times as far ${text(oneTrade.atFiveTimes)}.`,
        ]),
    wholeTest === null
      ? `What the same days could have done in another order is not known. That takes ${ENOUGH_TRADES} trades and ${ENOUGH_CANDLES} candles, and here are ${trades.length} and ${equity.length}.`
      : `We shuffled the days of this test ${wholeTest.histories} times. In half of them the money fell ${wholeTest.oneIn2.percent}% or more from a high, in 1 of 20 it fell ${wholeTest.oneIn20.percent}% or more, and in 1 of 100 ${wholeTest.oneIn100.percent}% or more. ${wholeTest.endedBelowStartPercent}% ended with less than the start. ${
          days30 === null
            ? 'The test is too short to say this for 30 days.'
            : `For 30 days alone that is ${days30.oneIn2.percent}%, ${days30.oneIn20.percent}% and ${days30.oneIn100.percent}%, and ${days30.endedBelowStartPercent}% ended with less.`
        }`,
    `Nobody can know the worst. We only know days like these, with whatever luck was in them. ${
      long || !('size' in order)
        ? 'The lab never borrows, so buying loses at most what you put in, and what it cost to hold. Selling short, which this test did not do, can lose more than you have.'
        : `The lab never borrows. But a short whose stop does not work has lost all your money once the price is up about ${shown(div(mul(start, HUNDRED), order.size))}%, and beyond that more than you have. Buying loses at most what you put in, and what it cost to hold.`
    }`,
  ];
  const starts = startsOf({ result, start, spanMs, grows: 'percentOfMoney' in input.size });
  return { seen, oneTrade, wholeTest, days30, starts, says };
}
