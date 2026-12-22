import type { Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenueDescriptor, UserVenueOrder, VenueTrigger } from './user-venue.js';

export type TriggerEntry = PlaceUserOrderIntent & { readonly trigger: VenueTrigger; readonly reduceOnly: false };

export function takesTriggerEntry(venue: Pick<UserVenueDescriptor, 'entersOnTrigger'>): boolean {
  return venue.entersOnTrigger === true;
}

/** External: On a perpetual, a trigger order that isn't reduce-only opens or grows a position; on cash spot nothing is reduce-only, so ask only of a perpetual. */
export function isTriggerEntry(order: PlaceUserOrderIntent): order is TriggerEntry {
  return order.trigger != null && !order.reduceOnly;
}

export function waitsToEnter(order: Pick<UserVenueOrder, 'trigger' | 'reduceOnly'>): boolean {
  return order.trigger?.state === 'waiting' && !order.reduceOnly;
}

export function triggerFiresAbove(side: 'buy' | 'sell', role: VenueTrigger['role']): boolean {
  return (role === 'stop_loss') === (side === 'buy');
}

export function firesAtOnce(order: { readonly side: 'buy' | 'sell'; readonly trigger: VenueTrigger }, price: Amount): boolean {
  return triggerFiresAbove(order.side, order.trigger.role) ? price >= order.trigger.price : price <= order.trigger.price;
}

export function triggerEntryProblem(order: TriggerEntry): string | null {
  if (order.parentClientOrderKey) return 'an entry waits for a price of its own, not for another order';
  if (order.type === 'limit')
    return order.timeInForce === 'GTC' ? null : 'a triggered limit rests on the book until it fills: its time in force is GTC';
  if (order.timeInForce !== 'IOC') return 'a triggered market order is sent as IOC at its worst price';
  const bounded = order.side === 'buy' ? order.price >= order.trigger.price : order.price <= order.trigger.price;
  return bounded
    ? null
    : `a market ${order.side} that waits for its trigger has a worst price at or ${order.side === 'buy' ? 'above' : 'below'} the trigger`;
}
