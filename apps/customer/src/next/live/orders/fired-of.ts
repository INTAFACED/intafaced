/** Whether a stop or a target of a position fired and still has a part to go. Nothing here acts, so whoever only reads an account can load it too. */
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { isLive } from '../../../features/trade/risk/hurt';
import type { Fired, Guard } from '../../plug';
import { add, dec, str, ZERO, type Scaled } from './amounts';

export const closes = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder) =>
  o.symbol === position.symbol && o.reduceOnly && o.side === (position.side === 'long' ? 'sell' : 'buy');
export const kindOf = (role: string): Guard['kind'] => (/stop/.test(role) ? 'stop' : 'target');

/** The stops of a position, or its targets, that fired and still have a part to go. Null: none does, also once the exchange gave up on the rest. */
export function firedOf(
  position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>,
  orders: readonly VenueOrder[],
  kind: Guard['kind'] = 'stop',
): Fired | null {
  const all = orders.filter((o) => isLive(o) && closes(position, o) && o.trigger?.state === 'triggered' && kindOf(o.trigger.role) === kind);
  if (all.length === 0) return null;
  const size = dec(position.size) ?? ZERO;
  const sum = (of: (o: VenueOrder) => Scaled) => all.reduce((n, o) => add(n, of(o)), ZERO);
  // The exchange writes one for the whole position, whatever its size becomes, with size 0.
  const asks = sum((o) => dec(o.remaining) || size);
  const prices = new Set(all.map((o) => str(dec(o.trigger!.price) ?? ZERO)));
  return {
    trigger: prices.size === 1 ? [...prices][0]! : null,
    done: all.some((o) => o.fillUnverified) ? null : str(sum((o) => dec(o.filled) ?? ZERO)),
    left: str(asks < size ? asks : size),
  };
}
