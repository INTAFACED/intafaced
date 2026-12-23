import { compare, dec, ZERO } from './amounts';
import type { Asked, VenueOrder, VenuePosition } from '../../../features/trade/plain';
import type { Guard } from '../../plug';

/** A stop or target our engine still has to set on a part of an entry that filled, or couldn't set. */
export interface OwedExit {
  readonly id: string;
  readonly symbol: string;
  readonly kind: 'take_profit' | 'stop_loss';
  readonly triggerPrice: string;
  readonly status: 'waiting' | 'failed';
  readonly unprotected: string;
}

const closes = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder) =>
  o.symbol === position.symbol && o.reduceOnly && o.side === (position.side === 'long' ? 'sell' : 'buy');
/** A stop or a target, also one whose entry hasn't filled. Every other order is one that rests: to get in or to get out. */
export const isExit = (o: Pick<VenueOrder, 'reduceOnly' | 'trigger'>): boolean => o.reduceOnly && !!o.trigger;
export const kindOf = (role: string): Guard['kind'] => (/stop/.test(role) ? 'stop' : 'target');

/**
 * Every stop and target that belongs to a position, with what it is worth now. One that waits for its entry, one nobody
 * answered for and one that failed are listed and never counted as protection.
 */
export function guardsOf(
  position: Pick<VenuePosition, 'symbol' | 'side'>,
  orders: readonly VenueOrder[],
  owed: readonly OwedExit[] = [],
  asked: readonly Asked[] = [],
): Guard[] {
  const resting = orders.flatMap((o): Guard[] => {
    if (!o.trigger || o.trigger.state === 'triggered' || !closes(position, o)) return [];
    const orderId = o.venueClientOrderId ?? o.venueOrderId ?? '';
    const state = o.trigger.state === 'failed' ? 'lost' : o.waitsForEntry ? 'waiting' : 'armed';
    return [{ orderId, kind: kindOf(o.trigger.role), trigger: o.trigger.price, covers: o.remaining, state, rests: 'exchange' }];
  });
  const missing = owed
    .filter((one) => one.symbol === position.symbol && compare(dec(one.unprotected) ?? ZERO, ZERO) > 0)
    .map((one): Guard => {
      const state = one.status === 'failed' ? 'lost' : 'asked';
      return { orderId: one.id, kind: kindOf(one.kind), trigger: one.triggerPrice, covers: one.unprotected, state, rests: 'ours' };
    });
  const unanswered = asked
    .filter((one) => !resting.some((guard) => guard.orderId.toLowerCase() === one.id.toLowerCase() && guard.trigger === one.trigger))
    .map((one): Guard => ({
      orderId: one.id,
      kind: one.kind,
      trigger: one.trigger,
      covers: one.covers,
      state: 'asked',
      rests: 'exchange',
    }));
  return [...resting, ...missing, ...unanswered];
}
