/**
 * After money has left trading: the size of somebody's next order, made smaller by the share that left. Only a suggestion.
 *
 * The reason. A trade in the same dollars on less money is a bigger bet. Replayed on 4,107 public accounts, moving money out ruined more people
 * than it saved where they went on in their old dollars, and saved more than it ruined where they went on smaller.
 *
 * The rule. The usual size is the middle one of the last ten orders that opened or added something before the money left, of two middle ones the lower.
 * It is multiplied by what is in trading now, and divided by that and what left together. It ends when as much came back, or once three orders went in
 * after the money left. Under three such orders, or with less than 1% gone, there is nothing to say.
 */
import type { Dec, OrderRecord, Time } from '../plug.ts';
import type { Move } from '../plug/money.ts';
import { add, cmp, div, mul, round, sub } from './dec.ts';

const ORDERS = 3;
const HABIT = { least: 3, most: 10 } as const;

export interface Smaller {
  /** What an order of theirs usually came to, and how much less there is in trading, in dollars. */
  readonly usual: Dec;
  readonly less: Dec;
  /** In whole dollars, never more than the share that stayed. */
  readonly next: Dec;
}

/** Dollars that left the trading account, or are on their way out of it. What never went, or came back, didn't leave. */
export const leftTrading = (one: Move, dollar: string): boolean =>
  one.asset === dollar &&
  one.from.where === 'trading' &&
  one.to.where !== 'trading' &&
  (one.state === 'moving' || one.state === 'asking' || one.state === 'arrived');
const cameIn = (one: Move, dollar: string): boolean =>
  one.asset === dollar && one.to.where === 'trading' && one.from.where !== 'trading' && one.state === 'arrived' && !one.elsewhere;

/** `equity`: what is in trading now. `dollar`: the asset it is counted in. Null: nothing is suggested. */
export function smallerNext(orders: readonly OrderRecord[], moves: readonly Move[], equity: Dec, dollar: string): Smaller | null {
  if (cmp(equity, '0') <= 0) return null;
  const opened = orders
    .flatMap(({ did, from, size, price }) =>
      (did === 'opened' || did === 'added') && price !== null ? [{ at: from, value: mul(size, price, 'half-up') }] : [],
    )
    .sort((a, b) => b.at - a.at);
  let less: Dec = '0';
  let first: Time = Infinity;
  for (const one of moves) {
    const out = leftTrading(one, dollar);
    if (!out && !cameIn(one, dollar)) continue;
    const at = out ? one.startedAt : (one.endedAt ?? one.startedAt);
    if (opened.filter((order) => order.at > at).length >= ORDERS) continue;
    less = out ? add(less, one.amount) : sub(less, one.arrives ?? one.amount);
    if (out) first = Math.min(first, at);
  }
  const before = add(equity, less);
  if (cmp(less, '0') <= 0 || cmp(mul(less, '100', 'floor'), before) < 0) return null;
  const habit = opened
    .filter((order) => order.at < first)
    .slice(0, HABIT.most)
    .map((order) => order.value)
    .sort(cmp);
  const usual = habit[(habit.length - 1) >> 1];
  if (habit.length < HABIT.least || usual === undefined) return null;
  return { usual, less, next: round(div(mul(usual, equity, 'floor'), before, 'floor'), 0, 'floor') };
}
