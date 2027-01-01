import type { Amount } from '@intafaced/ledger-client/money';
import type { ExitOnFill, PlaceUserOrderIntent, UserVenueDescriptor, UserVenueOrder, VenueTrigger } from './user-venue.js';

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

/** Why these exits can't follow this entry. Each is judged against the price the entry may get in at that lies nearest to it. */
export function exitsOnFillProblem(order: PlaceUserOrderIntent): string | null {
  const exits: readonly Partial<ExitOnFill>[] | undefined = order.exitsOnFill;
  if (exits === undefined) return null;
  if (!isTriggerEntry(order)) return 'only an entry that waits for its price brings exits that are set once it fills';
  if (!Array.isArray(exits) || exits.length < 1 || exits.length > 2) return 'an entry brings one stop loss, one take profit, or both';
  const buys = order.side === 'buy';
  const { price: fires } = order.trigger;
  const limit = order.type === 'limit' ? order.price : fires;
  const roles = new Set<unknown>();
  for (const exit of exits) {
    if (!exit || (exit.role !== 'stop_loss' && exit.role !== 'take_profit')) return 'an exit is a stop_loss or a take_profit';
    if (roles.has(exit.role)) return 'an entry brings at most one stop loss and one take profit';
    roles.add(exit.role);
    if (exit.source !== 'mark' && exit.source !== 'last') return 'the source of an exit is mark or last';
    if (typeof exit.price !== 'bigint' || exit.price <= 0n) return 'the price of an exit is a positive decimal string';
    const below = (exit.role === 'stop_loss') === buys;
    const from = below === fires < limit ? fires : limit;
    if (below ? exit.price >= from : exit.price <= from)
      return `the ${exit.role === 'stop_loss' ? 'stop loss' : 'take profit'} of a ${order.side} is ${below ? 'below' : 'above'} the price it gets in at`;
  }
  return null;
}
