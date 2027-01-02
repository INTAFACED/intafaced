import { add } from '../../base/dec.ts';
import { centsTo, nearest } from '../../base/cents.ts';
import type { Dec } from '../../plug.ts';

export function splitCents(trades: Dec, coins: Dec, byIdeas: Dec = '0') {
  const change = nearest(add(trades, coins, byIdeas));
  const parts = centsTo([trades, coins, byIdeas], change);
  return { change, trades: parts[0]!, coins: parts[1]!, byIdeas: parts[2]! };
}
