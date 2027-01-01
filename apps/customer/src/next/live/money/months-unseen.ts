/**
 * Coins that no list saw come, in the months on paper. Nobody knows since when they lie there, so the past of the total counts them at their price of now,
 * as if they had been dollars. A month that is kept counted them at the price of the day it was told. So everything their price did since then was
 * called a correction, which went along with the market: +$126.66, +$120.66, +$114.05 in 13 minutes (the beta, 1 Jan 2027, #22266).
 * From the last moment that is kept on they lay there for certain. So from then on each moment counts them at its own price, and what that made is told
 * with the coins. Before anything is kept it stays as it is: their price made nobody anything that we know of.
 */
import { add, ratio, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import type { Unseen } from './coins';
import type { Pins } from './months-shared';
import type { Moment } from './past';

export function atTheirTime(
  moments: readonly Moment[],
  unseen: readonly Unseen[],
  { price, last }: { readonly price: (asset: string, at: Time) => Scaled | null; readonly last: Pins['last'] },
): readonly Moment[] {
  if (unseen.length === 0) return moments;
  // from the newest to the oldest: where nobody knows a price any more, a coin counts at the first one that is known, and made nothing before it
  const known = unseen.map((one) => ({ ...one, each: ratio(one.value, one.many) ?? ZERO }));
  const out = [...moments];
  for (let i = moments.length - 2; i >= 0; i--) {
    const moment = moments[i]!;
    let worth = moment.worth;
    const counted = known.map((one) => {
      const { asset, many, value } = one;
      if (last) one.each = price(asset, moment.t) ?? one.each;
      const was = last?.at === moment.t ? last.unseen.get(asset) : undefined;
      // as many as counted in the figure that is kept count in it again at the same price. More of them is news of that time
      const same = was ? (was.amount < many ? was.amount : many) : ZERO;
      const now = last ? add(was ? times(same, was.price) : ZERO, times(sub(many, same), one.each)) : value;
      worth = add(worth, sub(now, value));
      return { asset, amount: many, price: same === many && was ? was.price : one.each };
    });
    out[i] = { ...moment, worth, unseen: counted };
  }
  return out;
}
