import { add } from '../../base/dec.ts';
import { centsTo, nearest } from '../../base/cents.ts';
import type { Dec } from '../../plug.ts';

/** These amounts in cents that come to their sum as it is written. This is only for display, never a price used to simulate an order. */
export const centsOf = (values: readonly Dec[], sum = nearest(add('0', ...values))): Dec[] => centsTo(values, sum);
export function splitCents(trades: Dec, coins: Dec, byIdeas: Dec = '0') {
  const change = nearest(add(trades, coins, byIdeas));
  const parts = centsOf([trades, coins, byIdeas], change);
  return { change, trades: parts[0]!, coins: parts[1]!, byIdeas: parts[2]! };
}
