/** What the Borrow room says, worked out from what the exchange said. Nothing here is a promise: right before it is signed all of it is asked again. */
import { nearest, noBetter, noLess } from '../../../base/cents.ts';
import { add, cmp, div, max, min, mul, round, sign, sub } from '../../../base/dec.ts';
import { liquidationAt } from '../../../base/loan.ts';
import type { Dec } from '../../../plug.ts';
import type { BorrowCoin, BorrowNow, BorrowSold } from '../../../plug/rooms/borrow.ts';
import { cash } from '../../columns/figure.ts';

/** A coin is told to eight places, as the exchange counts it, without the zeros behind it. */
export const many = (amount: Dec, coin: string): string =>
  `${round(amount, 8, 'ceil')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')} ${coin}`;
export const share = (part: Dec, places = 0, way: 'half-up' | 'floor' | 'ceil' = 'half-up'): string =>
  `${round(mul(part, '100', way), places, way).replace(/\.0+$/, '')}%`;
/** How far they can fall, never further than it is. */
const falls = (fall: Dec): string => share(fall, 0, 'floor');
/** So near that `falls` would say 0%. */
const isNear = (fall: Dec): boolean => cmp(fall, '0.01') < 0;
/** The most they can lose when the exchange sells, never less than it is. */
const lost = (coins: readonly BorrowCoin[]): string =>
  share(
    coins.reduce<Dec>((most, one) => max(most, one.soldBelow), '0'),
    0,
    'ceil',
  );

/**
 * Of the coin, how much more is put behind so many dollars more: a little more than it takes now, for a price that falls until it arrives, and never more
 * than is free. The exchange takes exactly this, so what is said of it before the press stays true. Null: its price isn't known.
 */
export function takes(now: BorrowNow, coin: BorrowCoin, amount: Dec): Dec | null {
  let worth: Dec = '0';
  for (const one of now.coins) {
    if (sign(one.behind) === 0) continue;
    if (one.price === null) return null;
    worth = add(worth, mul(one.behind, one.price, 'floor'));
  }
  if (coin.price === null) return null;
  const lacks = sub(div(add(now.owed, amount), now.most, 'ceil'), worth);
  if (sign(lacks) <= 0) return '0';
  const needs = round(div(lacks, coin.price, 'ceil'), 8, 'ceil');
  return max(needs, min(coin.free, round(mul(needs, '1.02', 'ceil'), 8, 'ceil')));
}
/** How it stands once so many dollars more are borrowed, as the exchange will say it then. Null: a price isn't known. */
export function once(now: BorrowNow, coin: BorrowCoin, amount: Dec): BorrowNow | null {
  const needs = takes(now, coin, amount);
  if (needs === null) return null;
  const owed = add(now.owed, amount),
    coins = now.coins.map((one) => (one.coin === coin.coin ? { ...one, free: sub(one.free, needs), behind: add(one.behind, needs) } : one)),
    behind = coins.filter((one) => sign(one.behind) > 0),
    holds = behind.reduce<Dec>((sum, one) => add(sum, mul(mul(one.behind, one.price ?? '0', 'floor'), one.sellsAt, 'floor')), '0'),
    [first, second] = behind;
  if (!first || sign(holds) === 0) return null;
  return {
    ...now,
    owed,
    coins,
    sells: {
      fall: max('0', sub('1', div(owed, holds, 'ceil'))),
      price: second ? null : div(owed, mul(first.behind, first.sellsAt, 'floor'), 'ceil'),
    },
  };
}
/** Those they own, or that stand behind it already. */
export const theirs = ({ coins }: BorrowNow): readonly BorrowCoin[] => coins.filter((one) => sign(one.free) > 0 || sign(one.behind) > 0);

export function rateSays({ yearly, owed }: BorrowNow): string {
  if (yearly === null) return 'Interest rate unknown. New loans are paused.';
  const day = div(mul(max(owed, '100'), yearly, 'ceil'), '365', 'ceil');
  const about = sign(owed) > 0 && cmp(owed, '100') >= 0 ? `${cents(day)} a day on your loan` : `${cents(day)} a day per $100`;
  return `${share(yearly, 2)} a year, ${about}. Variable rate, charged hourly.`;
}
/** The interest so far. Something that costs never reads as nothing. */
export const costSays = ({ cost }: BorrowNow): string => (sign(cost) > 0 && cmp(cost, '0.01') < 0 ? 'less than $0.01' : cash(noLess(cost)));
const cents = (value: Dec): string => (cmp(value, '0.01') < 0 ? 'less than $0.01' : `about ${cash(noLess(value))}`);

export function sellsSays(now: BorrowNow): string | null {
  const { sells } = now;
  if (!sells) return null;
  const only = now.coins.filter((one) => sign(one.behind) > 0);
  const [first] = only;
  if (sells.fall === null) return 'Liquidation price unknown: the coin’s price can’t be read right now.';
  if (sign(sells.fall) <= 0) return 'Liquidation threshold reached. The exchange can sell your collateral to repay the loan.';
  if (only.length === 1 && first && sells.price) {
    return `Liquidation if ${first.coin} falls below $${liquidationAt(sells.price)}, ${isNear(sells.fall) ? 'less than 1%' : falls(sells.fall)} from here. The exchange can sell some or all of your ${first.coin} collateral, up to ${lost(only)} below market price.`;
  }
  return `Liquidation if your collateral falls ${isNear(sells.fall) ? 'less than 1%' : falls(sells.fall)} together. The exchange can sell some or all of it, up to ${lost(only)} below market price.`;
}

/** What the exchange did, after it happened. */
export const soldSays = ({ coins, offLoan }: BorrowSold, at: string): string =>
  `Liquidated ${at}: ${coins.map((one) => many(one.amount, one.coin)).join(' and ')} sold, ${cash(nearest(offLoan))} off your loan.`;

/** What stops this amount, in words. Null: nothing does. */
export function stops(now: BorrowNow, coin: BorrowCoin, amount: Dec): string | null {
  if (now.yearly === null) return rateSays(now);
  if (coin.price === null || coin.room === null) return `${coin.coin} price unknown right now. Try again in a moment.`;
  if (cmp(coin.room, now.least) < 0) return `Not enough free ${coin.coin} for the minimum loan of ${cash(now.least).replace(/\.00$/, '')}.`;
  if (cmp(amount, now.least) < 0) return `Minimum ${cash(now.least).replace(/\.00$/, '')}.`;
  if (cmp(amount, coin.room) > 0) return `Maximum ${cash(noBetter(coin.room))} against your ${coin.coin}.`;
  return null;
}
/** When the exchange would sell once so much is borrowed, in the words that stand there afterwards. */
export function wouldSell(now: BorrowNow, coin: BorrowCoin, amount: Dec): string | null {
  const then = once(now, coin, amount),
    says = then && sellsSays(then);
  if (!says || sign(now.owed) === 0) return says;
  return `After this loan: ${says.charAt(0).toLowerCase()}${says.slice(1)}`;
}
/** What it takes, before anybody signs. */
export function takesSays(now: BorrowNow, coin: BorrowCoin, amount: Dec): string | null {
  const needs = takes(now, coin, amount);
  if (needs === null) return null;
  return sign(needs) === 0
    ? 'No extra collateral needed.'
    : `${many(needs, coin.coin)} as collateral. Locked until repayment or liquidation.`;
}
/** Whether so much can go back now. */
export function backStops(now: BorrowNow, amount: Dec): string | null {
  if (sign(amount) <= 0) return 'Enter an amount.';
  const pays = min(amount, now.owed);
  if (now.mayLeave !== null && cmp(pays, now.mayLeave) > 0)
    return `Only ${cash(noBetter(max(now.mayLeave, '0')))} available in Trading. Transfer dollars there first, or repay less.`;
  return null;
}
