import { add, cmp, round, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';

/** Round the sum once. Give the cents above the floors to the largest fractions, in input order for a tie.
 * Floors work for losses as well as gains. This is only for display, never a price used to simulate an order. */
export function centsOf(values: readonly Dec[], sum = round(add(...values), 2, 'half-up')): Dec[] {
  const parts = values.map((v) => round(v, 2, 'floor'));
  let extra = sub(sum, add(...parts));
  const byRemainder = values.map((v, i) => ({ i, remainder: sub(v, parts[i]!) })).sort((a, b) => cmp(b.remainder, a.remainder));
  for (const { i } of byRemainder) {
    if (cmp(extra, '0.01') < 0) break;
    parts[i] = add(parts[i]!, '0.01');
    extra = sub(extra, '0.01');
  }
  return parts;
}
export function splitCents(trades: Dec, coins: Dec, byIdeas: Dec = '0') {
  const change = round(add(trades, coins, byIdeas), 2, 'half-up');
  const parts = centsOf([trades, coins, byIdeas], change);
  return { change, trades: parts[0]!, coins: parts[1]!, byIdeas: parts[2]! };
}
