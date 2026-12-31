import { SCALE, div, max, min, mul, parseAmount, sum, type Amount } from '@intafaced/money-math';
import type { ExitKind, Size } from '@intafaced/strategy-lab-contract';
import { SMALLEST_USD } from '../format/check.js';
import { BPS, HUNDRED, need, roundDown, rootOfShare, turns, type Candle } from '../fx.js';
import { decide, type Position, type Signal } from '../signal/signal.js';

export interface Costs {
  readonly venueFeeBps: Amount;
  readonly appFeeBps: Amount;
  /** Between the best buyer and the best seller. A fill pays half of it. */
  readonly spreadBps: Amount;
  readonly slippageBps: Amount;
  readonly delayMs: number;
}

/** Hour -> the venue's hourly rate. Positive: longs pay shorts. */
export type Funding = ReadonlyMap<number, Amount>;

export interface EngineInput {
  readonly bars: readonly Candle[];
  readonly spanMs: number;
  /** Candles before this one only warm the signal up. */
  readonly tradeFrom: number;
  readonly signal: Signal;
  readonly size: Size;
  readonly stopPercent: Amount;
  readonly targetPercent: Amount | null;
  readonly money: Amount;
  readonly costs: Costs;
  readonly funding: Funding;
  readonly sizeDecimals: number;
  /** Close what is still open at the last candle's close, with costs. Otherwise it is valued there. */
  readonly closeAtEnd: boolean;
}

export interface Fill {
  /** Open time of the candle it happened in. */
  readonly at: number;
  readonly buy: boolean;
  readonly size: Amount;
  /** The market's price, and what was paid or got after spread, slippage and delay. */
  readonly base: Amount;
  readonly price: Amount;
  /** Money in (+) or out (-), without fees. */
  readonly cash: Amount;
  readonly venueFee: Amount;
  readonly appFee: Amount;
  readonly spread: Amount;
  readonly slippage: Amount;
  readonly delay: Amount;
}

export interface EngineTrade {
  /** Open time of the candle whose close decided the entry, and the exit where a close decided it. */
  readonly decidedAt: number;
  readonly long: boolean;
  readonly entry: Fill;
  readonly exit: Fill | null;
  readonly exitKind: ExitKind | null;
  readonly exitDecidedAt: number | null;
  /** Positive: paid. */
  readonly funding: Amount;
  /** With an open trade valued at the last close. */
  readonly net: Amount;
}

export interface EngineResult {
  readonly trades: readonly EngineTrade[];
  readonly skipped: readonly { readonly at: number; readonly why: string }[];
  /** Per candle from `tradeFrom` on: the money at its close. */
  readonly equity: readonly { readonly t: number; readonly money: Amount }[];
  /** Per candle from `tradeFrom` on, in one letter each: what was decided. For comparing two runs. */
  readonly decisions: readonly string[];
  readonly end: Amount;
  /** Hours a position was open for which the venue's funding rate is not known. */
  readonly hoursWithoutFunding: number;
  /** Open time of the first candle in which a position was closed because too little money was left behind it. null: that never happened. */
  readonly ranOutAt: number | null;
}

const HOUR = 3_600_000;

const bpsOf = (amount: Amount, bps: Amount): Amount => div(mul(amount, bps, 'ceil'), BPS, 'ceil');

/** The costs one after the other, but together no more than `most`. */
function within(costs: readonly Amount[], most: Amount): Amount[] {
  let left = most;
  return costs.map((cost) => {
    const taken = min(cost, left);
    left -= taken;
    return taken;
  });
}

export interface FillInput {
  readonly at: number;
  readonly buy: boolean;
  readonly size: Amount;
  readonly base: Amount;
  /** How far the price ran against us before it was filled, for each coin. */
  readonly delayMove: Amount;
  readonly costs: Costs;
}

/**
 * One fill at `base`, moved against us. Every cost is rounded up. A sale never costs more than it is worth: where the price falls away it
 * brings nothing, and no fee is taken from nothing. So a long can never lose more than was paid for it, and the funding on top.
 */
export function fillAt({ at, buy, size, base, delayMove, costs }: FillInput): Fill {
  const value = mul(size, base);
  const wanted = [bpsOf(base, costs.spreadBps / 2n), bpsOf(base, costs.slippageBps), delayMove];
  const moves = buy ? wanted : within(wanted, base);
  const parts = moves.map((move) => mul(size, move, 'ceil'));
  const [spread = 0n, slippage = 0n, delay = 0n] = buy ? parts : within(parts, value);
  const moved = sum(moves);
  const price = buy ? base + moved : base - moved;
  const paid = spread + slippage + delay;
  const traded = buy ? value + paid : value - paid;
  const fees = [costs.venueFeeBps, costs.appFeeBps].map((bps) => bpsOf(traded, bps));
  const [venueFee = 0n, appFee = 0n] = buy ? fees : within(fees, traded);
  return {
    at,
    buy,
    size,
    base,
    price,
    cash: buy ? -traded : traded,
    venueFee,
    appFee,
    spread,
    slippage,
    delay,
  };
}

/** How far the price is expected to have run against us in the delay: the candle's worst move, times the root of the share of time. */
function delayMoveOf(bar: Candle, buy: boolean, { costs, spanMs }: Pick<EngineInput, 'costs' | 'spanMs'>): Amount {
  if (costs.delayMs === 0) return 0n;
  return mul(buy ? bar.h - bar.o : bar.o - bar.l, rootOfShare(costs.delayMs, spanMs), 'ceil');
}

export const feeOf = (f: Fill): Amount => f.venueFee + f.appFee;

/** Where the stop sits: measured from the market's price at the entry. */
export const stopPriceOf = (base: Amount, long: boolean, percent: Amount): Amount => {
  const away = div(mul(base, percent), HUNDRED);
  return long ? base - away : base + away;
};
/**
 * External: the exchange closes a position when less than half of its first margin is left behind it. That is a sixth of what is held where a
 * coin allows the least borrowing, 3 times, and less elsewhere. The lab takes the sixth for every coin.
 */
const LEAST_BEHIND = SCALE / 6n;
/**
 * The price at which so little is left. The lab never borrows, so with a stop of at most half the price only the cost of holding brings it there;
 * without this a test went on with money that was gone, and a later rise made it a gain. null: at no price.
 */
function ranOutPriceOf({ long, entry: { size } }: Pick<Open, 'long' | 'entry'>, cash: Amount): Amount | null {
  if (long) return cash >= 0n ? null : div(-cash, mul(size, SCALE - LEAST_BEHIND), 'ceil');
  return div(max(cash, 0n), mul(size, SCALE + LEAST_BEHIND, 'ceil'), 'floor');
}
export const targetReached = (
  { long, price }: { readonly long: boolean; readonly price: Amount },
  close: Amount,
  percent: Amount | null,
): boolean => {
  if (percent === null) return false;
  const away = div(mul(price, percent), HUNDRED);
  return long ? close >= price + away : close <= price - away;
};

interface SizeInput {
  readonly size: Size;
  readonly money: Amount;
  readonly close: Amount;
  readonly decimals: number;
}
/** How much to order, decided at the candle's close with the money there is. Or why not. */
export function sizeFor({ size, money, close, decimals }: SizeInput): { readonly size: Amount } | { readonly why: string } {
  const usd = 'usd' in size ? parseAmount(size.usd) : div(mul(money, parseAmount(size.percentOfMoney)), HUNDRED);
  if (usd > money) return { why: 'not enough money for this size: the lab does not borrow' };
  const coins = roundDown(div(usd, close, 'floor'), decimals);
  if (mul(coins, close) < SMALLEST_USD) return { why: 'under the smallest order the venue takes, $10' };
  return { size: coins };
}

/**
 * The entry at the price it gets. That price can be far above the close the size was decided at, so the size is looked at again: what a long
 * pays with its costs, and what a short is worth, is never more than the money there is. It only ever gets smaller. null: less than the
 * venue takes would be left.
 */
export function entryAt({ money, decimals, ...order }: FillInput & Pick<SizeInput, 'money' | 'decimals'>): Fill | null {
  const { buy, base } = order;
  const fill = (coins: Amount): Fill => fillAt({ ...order, size: coins });
  const needs = (f: Fill): Amount => (buy ? feeOf(f) - f.cash : mul(f.size, base));
  /** At the price it gets, which can be below the one it was sized at. Closing has no smallest order. */
  const worthSending = (f: Fill): Fill | null => (mul(f.size, base) < SMALLEST_USD ? null : f);
  const most = max(money, 0n);
  let entry = fill(order.size);
  if (needs(entry) <= most) return worthSending(entry);
  entry = fill(roundDown(div(most, needs(fill(SCALE)), 'floor'), decimals));
  // Costs are rounded up for the whole order, which can be a last digit more than for its coins one by one.
  while (needs(entry) > most) entry = fill(entry.size - 10n ** BigInt(18 - decimals));
  return worthSending(entry);
}

interface Open {
  readonly decidedAt: number;
  readonly long: boolean;
  readonly entry: Fill;
  readonly stop: Amount;
  funding: Amount;
}

/**
 * Plays candles through a signal, one at a time. A decision falls at a candle's close and is filled at the next candle's open. The order
 * inside a candle: funding due at its open, fills at its open, funding inside it, the stop, then the close and its decision.
 */
export async function runEngine(input: EngineInput): Promise<EngineResult> {
  const { bars, costs, spanMs } = input;
  let cash = input.money;
  let open: Open | null = null;
  // Asked for by a function, because closing it happens in another one.
  const position = (): Open | null => open;
  let pending: { close: ExitKind | null; open: { long: boolean; size: Amount } | null; decidedAt: number } | null = null;
  const trades: EngineTrade[] = [];
  const skipped: { at: number; why: string }[] = [];
  const equity: { t: number; money: Amount }[] = [];
  const decisions: string[] = [];
  let hoursWithoutFunding = 0;
  let ranOutAt: number | null = null;

  const take = (f: Fill): Fill => {
    cash += f.cash - feeOf(f);
    return f;
  };
  const close = (exit: Fill, kind: ExitKind, decidedAt: number | null): void => {
    const o = need(position());
    take(exit);
    const net = o.entry.cash + exit.cash - feeOf(o.entry) - feeOf(exit) - o.funding;
    trades.push({
      decidedAt: o.decidedAt,
      long: o.long,
      entry: o.entry,
      exit,
      exitKind: kind,
      exitDecidedAt: decidedAt,
      funding: o.funding,
      net,
    });
    open = null;
  };
  const payFunding = (hour: number, price: Amount, onlyPaid = false): void => {
    if (open === null) return;
    const rate = input.funding.get(hour);
    if (rate === undefined) {
      hoursWithoutFunding += 1;
      return;
    }
    const due = mul(mul(open.entry.size, price), rate);
    const paid = open.long ? due : -due;
    if (onlyPaid && paid < 0n) return;
    open.funding += paid;
    cash -= paid;
  };

  const turn = turns();
  for (let i = 0; i < bars.length; i += 1) {
    // Rules never wait for anything, so without this a long test would hold up everybody else's request.
    await turn();
    const bar = need(bars[i]);
    const firstHour = Math.ceil(bar.t / HOUR) * HOUR;
    if (firstHour === bar.t) payFunding(bar.t, bar.o);

    if (pending !== null) {
      const p: NonNullable<typeof pending> = pending;
      pending = null;
      const o = position();
      if (p.close !== null && o !== null) {
        const buy = !o.long;
        const exit = { at: bar.t, buy, size: o.entry.size, base: bar.o, delayMove: delayMoveOf(bar, buy, input), costs };
        close(fillAt(exit), p.close, p.decidedAt);
      }
      if (p.open !== null) {
        const { long, size } = p.open;
        const order = { at: bar.t, buy: long, size, base: bar.o, delayMove: delayMoveOf(bar, long, input), costs };
        const entry = entryAt({ ...order, money: cash, decimals: input.sizeDecimals });
        if (entry === null)
          skipped.push({
            at: p.decidedAt,
            why: 'before it was filled the price moved, and at that price it was under the smallest order the venue takes, $10',
          });
        else open = { decidedAt: p.decidedAt, long, entry: take(entry), stop: stopPriceOf(bar.o, long, input.stopPercent), funding: 0n };
      }
    }
    const held = position();
    const ranOut = held === null ? null : ranOutPriceOf(held, cash);
    // Whichever the price reaches first.
    const isRanOutFirst = held !== null && ranOut !== null && (held.long ? ranOut > held.stop : ranOut < held.stop);
    const limit = held === null ? 0n : isRanOutFirst ? need(ranOut) : held.stop;
    const stopped = held !== null && (held.long ? bar.l <= limit : bar.h >= limit);
    // When inside the candle the stop was hit is not known, so funding is charged up to its end and none is received.
    for (let hour = firstHour === bar.t ? bar.t + HOUR : firstHour; hour < bar.t + spanMs; hour += HOUR) payFunding(hour, bar.o, stopped);

    if (held !== null && stopped) {
      const base = held.long ? min(bar.o, limit) : max(bar.o, limit);
      if (isRanOutFirst) ranOutAt ??= bar.t;
      close(fillAt({ at: bar.t, buy: !held.long, size: held.entry.size, base, delayMove: 0n, costs }), 'stop', null);
    }

    const now = position();
    const side: Position = now === null ? 'flat' : now.long ? 'long' : 'short';
    const wish = await input.signal.next(bar, side);
    if (i < input.tradeFrom) continue;

    const target = now !== null && targetReached({ long: now.long, price: now.entry.price }, bar.c, input.targetPercent);
    const decision = decide(side, wish, target);
    if (decision.both) skipped.push({ at: bar.t, why: 'it asked to buy and to sell short at the same moment' });
    decisions.push(`${decision.close ?? '-'}/${decision.open ?? '-'}`);
    const worth = now === null ? 0n : now.long ? mul(now.entry.size, bar.c) : -mul(now.entry.size, bar.c);
    if (decision.close !== null || decision.open !== null) {
      let order: { long: boolean; size: Amount } | null = null;
      if (decision.open !== null) {
        const sized = sizeFor({ size: input.size, money: cash + worth, close: bar.c, decimals: input.sizeDecimals });
        if ('why' in sized) skipped.push({ at: bar.t, why: sized.why });
        else order = { long: decision.open === 'long', size: sized.size };
      }
      pending = { close: decision.close, open: order, decidedAt: bar.t };
    }
    equity.push({ t: bar.t, money: cash + worth });
  }

  const last = bars[bars.length - 1];
  const left = position();
  if (left !== null && last !== undefined) {
    if (input.closeAtEnd) {
      // It was held to the last moment of the last candle. When that is a full hour, its funding is due.
      const over = last.t + spanMs;
      if (over % HOUR === 0) payFunding(over, last.c);
      close(fillAt({ at: last.t, buy: !left.long, size: left.entry.size, base: last.c, delayMove: 0n, costs }), 'end', last.t);
      const point = equity[equity.length - 1];
      if (point) equity[equity.length - 1] = { t: point.t, money: cash };
    } else {
      const worth = left.long ? mul(left.entry.size, last.c) : -mul(left.entry.size, last.c);
      const net = left.entry.cash + worth - feeOf(left.entry) - left.funding;
      trades.push({ ...left, exit: null, exitKind: null, exitDecidedAt: null, net });
      cash += worth;
    }
  }
  return { trades, skipped, equity, decisions, end: cash, hoursWithoutFunding, ranOutAt };
}
