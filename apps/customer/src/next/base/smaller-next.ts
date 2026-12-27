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
import { add, cmp, div, min, mul, round, sub } from './dec.ts';

const ORDERS = 3;
const HABIT = { least: 3, most: 10 } as const;

export interface Smaller {
  /** What an order of theirs usually came to, and how much less there is in trading, in dollars. */
  readonly usual: Dec;
  readonly less: Dec;
  /** In whole dollars, never more than the share that stayed. */
  readonly next: Dec;
}

interface Flow {
  readonly at: Time;
  readonly out: boolean;
  left: Dec;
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
  const ordersIn = (from: Time, to: Time) => opened.filter((order) => order.at > from && order.at <= to).length;
  const flows = moves
    .flatMap((one): Flow[] => {
      if (leftTrading(one, dollar)) return [{ at: one.startedAt, out: true, left: one.amount }];
      return cameIn(one, dollar) ? [{ at: one.endedAt ?? one.startedAt, out: false, left: one.arrives ?? one.amount }] : [];
    })
    .sort((a, b) => a.at - b.at);
  // What comes in fills up what left within three orders before it. Only the rest is new money, and counts against what leaves later.
  for (const [i, back] of flows.entries()) {
    if (back.out) continue;
    for (const gone of flows.slice(0, i).reverse()) {
      if (!gone.out || ordersIn(gone.at, back.at) >= ORDERS) continue;
      const filled = min(gone.left, back.left);
      gone.left = sub(gone.left, filled);
      back.left = sub(back.left, filled);
    }
  }
  const recent = flows.filter((one) => ordersIn(one.at, Infinity) < ORDERS);
  const less = recent.reduce((sum, one) => (one.out ? add(sum, one.left) : sub(sum, one.left)), '0');
  const first = Math.min(...recent.filter((one) => one.out && cmp(one.left, '0') > 0).map((one) => one.at));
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
