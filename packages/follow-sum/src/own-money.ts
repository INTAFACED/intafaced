/**
 * A copy trades with its own money and never with borrowed money. This is the one place that says so: the sum over the past, what a copy should hold
 * now, and the last look before an order leaves all ask here. So what somebody is told beforehand and what is traded for them follow one rule.
 *
 * Why no position is ever closed by force before its stop, whatever the coins do together (`own-money.law.test.ts` tries it on random markets):
 * - All that is open, at the prices it was opened at, never comes to more than the copy's own money. A profit on paper isn't that yet.
 * - A stop lies at most half of the price away. Sold a tenth worse than that, a long has lost 55 cents of each dollar and a short 65.
 * - The exchange keeps half of what its largest leverage asks for, and only coins with 5 times or more are copied: at most 10 cents of each dollar.
 * What is left between the two is there for the funding of a bad day.
 * Funding is asked on what a position is worth now, so one that rose a lot can cost more than was put in. That's why a copy looks at two things for as
 * long as anything is open, and holds less where one of them no longer fits (`staysOf`): the first line, and that all of it isn't worth more than two
 * and a half times that money. Selling makes the profit its own, so it can go on with it.
 */
import { div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { MarginStep, Market } from './types.js';

/** The farthest a stop of a copy may lie, as a part of the price. */
export const STOP_MOST = SCALE / 2n;
/** A coin is copied only where the exchange itself would lend this many times the money, at the size the position can grow to. */
export const TIMES_LEAST = 5n * SCALE;
/** So much larger than on its first day a position can be worth at its stop: a short whose price rose by a half, closed a tenth worse. */
const GROWS_TO = 2n;

/**
 * What of a copy's money is its own to open something with. `worth`: all of it, with what is open at the price of now. `made`: what is open made so
 * far, below zero when it lost. What was won there can be gone tomorrow, so it counts once it is closed. What was lost there is gone already.
 */
export const ownMoney = ({ worth, made }: { readonly worth: Amount; readonly made: Amount }): Amount => max(ZERO, min(worth, worth - made));

/** The most dollars of one market a copy may hold. Null: as much as its money allows. Zero: that coin isn't copied. */
export function mostOf({
  margin,
  steps,
}: {
  readonly margin: Market['margin'];
  readonly steps: readonly Pick<MarginStep, 'from' | 'mostLeverage'>[];
}): Amount | null {
  // Where each position has only the money that was set aside for it, all the rest of the money can't hold it up to its stop.
  if (margin !== 'shared' || steps.length === 0) return ZERO;
  const tooLittle = steps.filter((step) => step.mostLeverage < TIMES_LEAST).map((step) => step.from);
  return tooLittle.length === 0 ? null : tooLittle.reduce((least, from) => min(least, from)) / GROWS_TO;
}

export interface Using {
  readonly own: Amount;
  /** All that is open or on its way, each at the price it was opened at. */
  readonly inUse: Amount;
  /** The part of that which is in this market. */
  readonly here: Amount;
  readonly most: Amount | null;
}
/** How many dollars more may be opened in a market, before fees. */
export function mayOpen({ own, inUse, here, most }: Using): Amount {
  const free = max(ZERO, own - inUse);
  return most === null ? free : min(free, max(ZERO, most - here));
}
/** What is open may be a tenth more than its money before it sells, or every cent of funding would be an order. */
const OVER = (11n * SCALE) / 10n;
/** So many times its money may all of it be worth, and it sells down to so many. */
const [WORTH_MOST, WORTH_AFTER] = [(25n * SCALE) / 10n, 2n * SCALE];
export interface Holding {
  /** The copy's money without what is open made or lost so far: only funding, fees and closed trades change it. */
  readonly booked: Amount;
  readonly inUse: Amount;
  /** What all of it is worth at the prices of now, longs and shorts added up. */
  readonly worthNow: Amount;
}
/** The part of everything open that a copy may go on holding. No falling price makes it sell here: that is what its stops are for. */
export function staysOf({ booked, inUse, worthNow }: Holding): Amount {
  const money = max(ZERO, booked);
  if (inUse <= mul(money, OVER, 'floor') && worthNow <= mul(money, WORTH_MOST, 'floor')) return SCALE;
  const by = (most: Amount, of: Amount): Amount => (of <= most ? SCALE : div(most, of, 'floor'));
  return min(by(money, inUse), by(mul(money, WORTH_AFTER, 'floor'), worthNow));
}
/** What an order takes of the money: all it is worth at the worst price it may get, and its fee. */
export const takes = (worth: Amount, feeBps: Amount): Amount => worth + div(mul(worth, feeBps, 'ceil'), 10_000n * SCALE, 'ceil');
