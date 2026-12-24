/** Whether something in a list of trades is more than chance. Nothing here is said to anybody: it only decides whether a sentence may be said. */
import { ZERO, type Scaled } from '../../../data/decimal';
import { resultOf, type Fact } from './facts';

const middleOf = (sorted: readonly number[]): number =>
  sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
export const middle = (all: readonly number[]): number => (all.length ? middleOf([...all].sort((a, b) => a - b)) : 0);

/** How far apart two groups lie, in standard errors: below zero when `a` is the lower one. By rank, so that no single huge trade decides it. */
export function apart(a: readonly number[], b: readonly number[]): number {
  if (!a.length || !b.length) return 0;
  const all = [...a.map((value) => ({ value, first: true })), ...b.map((value) => ({ value, first: false }))].sort(
    (x, y) => x.value - y.value,
  );
  let [ranks, ties] = [0, 0];
  for (let from = 0; from < all.length;) {
    let to = from;
    while (to < all.length && all[to]!.value === all[from]!.value) to += 1;
    const same = to - from;
    // everybody who is equal gets the middle place of them
    for (let at = from; at < to; at += 1) if (all[at]!.first) ranks += (from + to + 1) / 2;
    ties += same ** 3 - same;
    from = to;
  }
  const [n, m, whole] = [a.length, b.length, all.length];
  const spread = Math.sqrt(((n * m) / 12) * (whole + 1 - ties / (whole * (whole - 1))));
  return spread > 0 ? (ranks - (n * (n + 1)) / 2 - (n * m) / 2) / spread : 0;
}

const DAY = 86_400_000;
export const daysIn = (facts: readonly Pick<Fact, 'from'>[]): number => new Set(facts.map((one) => Math.floor(one.from / DAY))).size;

/**
 * A group of trades that lost or made money, and would have in either half of the time and without its largest trade: so it is something this
 * person does, and not one day. The facts stand by time.
 */
export function steady(group: readonly Fact[], way: 'lost' | 'made', least = 20, days = 8): boolean {
  if (group.length < least || daysIn(group) < days) return false;
  const is = (sum: Scaled) => (way === 'lost' ? sum < ZERO : sum > ZERO);
  const half = Math.floor(group.length / 2);
  const largest = group.reduce((most, one) => ((way === 'lost' ? one.result < most.result : one.result > most.result) ? one : most));
  return is(resultOf(group.slice(0, half))) && is(resultOf(group.slice(half))) && is(resultOf(group.filter((one) => one !== largest)));
}
