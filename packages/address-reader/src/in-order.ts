import type { Amount } from '@intafaced/ledger-client/money';
import type { RealFill } from './types.js';

export const fillDelta = (fill: RealFill): Amount => (fill.side === 'buy' ? fill.size : -fill.size);

/**
 * Trades of one market and one millisecond in the order they were made. Each says what was held before it, so it leads from there to what it left, and the
 * order is the one way through all of them. A big order that eats through the book is hundreds of trades, so this takes one pass, however many there are.
 * `held`: what the trade before them left. Null: there is no such way, because one is missing.
 */
function chained(fills: readonly RealFill[], held: Amount | undefined): readonly RealFill[] | null {
  const from = new Map<Amount, RealFill[]>();
  const open = new Map<Amount, number>();
  // The last of each list is taken first, so the lists are filled from the back.
  for (const fill of fills.toReversed()) {
    const after = fill.before + fillDelta(fill);
    const there = from.get(fill.before);
    if (there) there.push(fill);
    else from.set(fill.before, [fill]);
    open.set(fill.before, (open.get(fill.before) ?? 0) + 1);
    open.set(after, (open.get(after) ?? 0) - 1);
  }
  const begin = [...open].find(([, more]) => more === 1)?.[0] ?? (held !== undefined && from.has(held) ? held : fills[0]?.before);
  if (begin === undefined) return null;
  const way: RealFill[] = [];
  const path: { readonly at: Amount; readonly by: RealFill | null }[] = [{ at: begin, by: null }];
  for (let last = path.at(-1); last; last = path.at(-1)) {
    const next = from.get(last.at)?.pop();
    if (next) path.push({ at: next.before + fillDelta(next), by: next });
    else if (path.pop()?.by) way.push(last.by as RealFill);
  }
  way.reverse();
  const fits = way.every((fill, i) => i === 0 || (way[i - 1] as RealFill).before + fillDelta(way[i - 1] as RealFill) === fill.before);
  return fits && way.length === fills.length ? way : null;
}

/** The oldest first, and those of one market and one millisecond as they were made. */
export function orderSameMsFills(lines: readonly RealFill[]): RealFill[] {
  const sorted = [...lines].sort((a, b) => a.atMs - b.atMs);
  const held = new Map<string, Amount>();
  for (let i = 0; i < sorted.length;) {
    let end = i;
    const places = new Map<string, number[]>();
    for (; end < sorted.length && sorted[end]?.atMs === sorted[i]?.atMs; end += 1) {
      const { coin } = sorted[end] as RealFill;
      const there = places.get(coin);
      if (there) there.push(end);
      else places.set(coin, [end]);
    }
    for (const [coin, at] of places) {
      const told = at.map((n) => sorted[n] as RealFill);
      const made = (at.length > 1 ? chained(told, held.get(coin)) : null) ?? told;
      made.forEach((fill, n) => (sorted[at[n] as number] = fill));
      const last = made.at(-1);
      if (last) held.set(coin, last.before + fillDelta(last));
    }
    i = end;
  }
  return sorted;
}
