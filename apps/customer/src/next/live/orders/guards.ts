import { add, compare, dec, str, sub, ZERO, type Scaled } from './amounts';
import { stopPastLiquidation, type Asked, type VenueOrder, type VenuePosition } from '../../../features/trade/plain';
import { isLive } from '../../../features/trade/risk/hurt';
import type { Fired, Guard, Order } from '../../plug';

export const orderFill = (order: VenueOrder): Order['filled'] => (order.fillUnverified ? { remaining: order.remaining } : order.filled);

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
/** The stop and the target that wait for this order to fill. */
export const exitsOf = ({ orders }: { readonly orders: readonly VenueOrder[] }, id: string): VenueOrder[] =>
  orders.filter((o) => o.waitsForEntry && o.trigger && o.parentClientOrderId?.toLowerCase() === id.toLowerCase());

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

/** The stops of a position that fired and still have a part to go. Null: none does, also once the exchange gave up on the rest. */
export function firedOf(position: Pick<VenuePosition, 'symbol' | 'side' | 'size'>, orders: readonly VenueOrder[]): Fired | null {
  const all = orders.filter(
    (o) => isLive(o) && closes(position, o) && o.trigger?.state === 'triggered' && kindOf(o.trigger.role) === 'stop',
  );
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

/** What an exit closes needs no more of its order than this. */
export interface Closing {
  readonly trigger?: { readonly price: string } | null;
  readonly remaining: string;
}
export interface Met<T> {
  readonly order: T;
  readonly at: string;
  readonly size: string;
}
/**
 * The stops, or the targets, of a position in the order the price meets them, each with what it closes: never more than those before it
 * left open. A stop at or past `end`, where the exchange closes the position by force, closes nothing. `bare` is what none of them closes.
 */
export function metFirst<T extends Closing>(
  { side, size }: Pick<VenuePosition, 'side' | 'size'>,
  exits: readonly T[],
  kind: Guard['kind'],
  end: string | null,
): { readonly parts: readonly Met<T>[]; readonly bare: Scaled } {
  const falls = (side === 'long') === (kind === 'stop');
  const late = (stop: string) =>
    kind === 'stop' && stopPastLiquidation({ side: side === 'long' ? 'buy' : 'sell', stop, liquidation: end, reduceOnly: false });
  const inTime = exits.flatMap((order) => {
    const at = order.trigger?.price ?? null;
    const price = dec(at);
    return at === null || price === null || late(at) ? [] : [{ order, at, price }];
  });
  let bare = dec(size) ?? ZERO;
  const parts: Met<T>[] = [];
  for (const { order, at } of inTime.sort((a, b) => (falls ? compare(b.price, a.price) : compare(a.price, b.price)))) {
    const asks = dec(order.remaining) ?? ZERO;
    // An exchange writes an exit for the whole position, whatever its size becomes, with size 0.
    const closes = asks > ZERO && asks < bare ? asks : bare;
    if (closes <= ZERO) break;
    parts.push({ order, at, size: str(closes) });
    bare = sub(bare, closes);
  }
  return { parts, bare };
}
