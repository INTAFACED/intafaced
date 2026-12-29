/**
 * After money has left trading: the size of somebody's next order, made smaller by the share that left. Only a suggestion.
 *
 * The reason. A trade in the same dollars on less money is a bigger bet. Replayed on 4,636 public accounts, moving money out after a win saved 322
 * from losing it all and ruined 42 where they stayed smaller until the money was back; in their old dollars it saved 32 and ruined 88.
 *
 * The rule. The usual size is the middle one of the last ten orders that opened or added something before the money left, of two middle ones the lower.
 * It is kept, because the exchange's list of orders is read only a week back. The suggestion is that size, multiplied by what is in trading now, and
 * divided by that and what is still away. It lasts until the money is back, or until somebody has sent a larger size than the suggested one three
 * times: that is an answer. Where nothing was kept and the week doesn't show it, nothing is said.
 */
import type { Dec, Market, OrderRecord, Time, UsualKept } from '../plug.ts';
import type { Move } from '../plug/money.ts';
import { add, cmp, div, isDec, max, mul, round, sub } from './dec.ts';

const HABIT = { least: 3, most: 10 } as const;
const ANSWERS = 3;
/** Back is all but a fiftieth of it: each way costs a fee. */
const FEES = '50';

/** The smallest size that is offered: a little above the market's own, so that it still stands after a step of the price. */
export const leastOf = (m: Pick<Market, 'minValue'>): Dec => max('12', mul(m.minValue, '1.2', 'half-up'));

export interface Smaller {
  /** What an order of theirs usually came to, and how much less there is in trading, in dollars. */
  readonly usual: Dec;
  readonly less: Dec;
  /** Nothing came in since, so `less` is what they took out and not what is left of it. */
  readonly whole: boolean;
  /** In whole dollars, never more than the share that stayed. */
  readonly next: Dec;
}
interface Flow {
  readonly at: Time;
  /** Below zero: it came in. */
  readonly out: Dec;
}

/** Dollars that left the trading account, or are on their way out of it. What never went, or came back, didn't leave. */
export const leftTrading = (one: Move, dollar: string): boolean =>
  one.asset === dollar &&
  one.from.where === 'trading' &&
  one.to.where !== 'trading' &&
  (one.state === 'moving' || one.state === 'asking' || one.state === 'arrived');
const cameIn = (one: Move, dollar: string): boolean =>
  one.asset === dollar && one.to.where === 'trading' && one.from.where !== 'trading' && one.state === 'arrived' && !one.elsewhere;

const flowsOf = (moves: readonly Move[], dollar: string): Flow[] =>
  moves
    .flatMap((one): Flow[] => {
      if (leftTrading(one, dollar)) return [{ at: one.startedAt, out: one.amount }];
      return cameIn(one, dollar) ? [{ at: one.endedAt ?? one.startedAt, out: sub('0', one.arrives ?? one.amount) }] : [];
    })
    .sort((a, b) => a.at - b.at);

/** The browser's storage can hold anything. What can't be read counts as nothing kept. */
const sound = (one: UsualKept | null): UsualKept | null =>
  one && typeof one.asset === 'string' && Number.isFinite(one.since) && (one.usual === null || isDec(one.usual)) ? one : null;

/**
 * What to keep from now on. `moves` has to be whole: a deposit that couldn't be read would look like money that is still away. The same object as
 * `was` where nothing changed.
 */
export function keptAfter(was: UsualKept | null, orders: readonly OrderRecord[], moves: readonly Move[], dollar: string): UsualKept | null {
  const old = sound(was);
  if (old && old.asset !== dollar) return was;
  const flows = flowsOf(moves, dollar);
  const opened = orders
    .flatMap(({ did, from, size, price }) =>
      (did === 'opened' || did === 'added') && price !== null ? [{ at: from, value: mul(size, price, 'half-up') }] : [],
    )
    .sort((a, b) => b.at - a.at);
  const begun = (after: Time): UsualKept | null => {
    for (const one of flows) {
      if (one.at <= after || cmp(one.out, '0') <= 0) continue;
      const habit = opened.filter((order) => order.at < one.at).slice(0, HABIT.most);
      const third = habit[HABIT.least - 1];
      if (!third) continue;
      const usual = habit.map((order) => order.value).sort(cmp)[(habit.length - 1) >> 1]!;
      // What came in since the third order before it was never part of the habit, so it counts against what left.
      return { asset: dollar, since: Math.max(after, third.at), usual, larger: 0 };
    }
    return null;
  };
  let now = old?.usual ? old : begun(old?.since ?? -Infinity);
  while (now) {
    const over = ended(now.since, flows, opened);
    if (over === null) return now === old ? was : now;
    now = begun(over);
  }
  // An answer stays one, or the same money would ask again.
  return old && old.usual === null ? was : null;
}

/** When the money was back and three orders followed: from there on their size is their own again. Null: it is still away, or only just back. */
function ended(since: Time, flows: readonly Flow[], opened: readonly { readonly at: Time }[]): Time | null {
  const later = flows.filter((one) => one.at > since);
  let away: Dec = '0';
  let left: Dec = '0';
  for (const at of [{ at: since, out: '0' }, ...later]) {
    away = add(away, at.out);
    if (cmp(at.out, '0') > 0) left = add(left, at.out);
    if (cmp(mul(away, FEES, 'floor'), left) > 0) continue;
    const next = later.find((one) => one.at > at.at && cmp(one.out, '0') > 0)?.at ?? Infinity;
    if (opened.filter((order) => order.at > at.at && order.at < next).length >= HABIT.least) return at.at;
  }
  return null;
}

/** `equity`: what is in trading now. Null: nothing is suggested. */
export function smallerNext(kept: UsualKept | null, moves: readonly Move[], equity: Dec, dollar: string): Smaller | null {
  const mine = sound(kept);
  if (!mine?.usual || mine.asset !== dollar || cmp(equity, '0') <= 0) return null;
  const since = flowsOf(moves, dollar).flatMap((one) => (one.at > mine.since ? [one.out] : []));
  const less = add('0', ...since);
  const before = add(equity, less);
  if (cmp(less, '0') <= 0 || cmp(mul(less, '100', 'floor'), before) < 0) return null;
  const whole = since.every((out) => cmp(out, '0') > 0);
  return { usual: mine.usual, less, whole, next: round(div(mul(mine.usual, equity, 'floor'), before, 'floor'), 0, 'floor') };
}

/** After an order went out for more than what was suggested. */
export const largerSent = (kept: UsualKept, now: Time): UsualKept =>
  kept.larger + 1 < ANSWERS ? { ...kept, larger: kept.larger + 1 } : { ...kept, since: now, usual: null, larger: 0 };
