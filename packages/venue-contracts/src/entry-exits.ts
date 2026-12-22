import type { PlaceUserOrderIntent, UserVenueDescriptor, UserVenueOrder, VenueTrigger } from './user-venue.js';

export interface EntryWithExits {
  readonly entry: PlaceUserOrderIntent;
  readonly exits: readonly PlaceUserOrderIntent[];
}

export function takesExitsWithEntry(venue: Pick<UserVenueDescriptor, 'exitsWithEntry'>): boolean {
  return venue.exitsWithEntry === true;
}

export function entryWithExitsOf(orders: readonly PlaceUserOrderIntent[]): EntryWithExits | null {
  const [entry, ...exits] = orders;
  if (!entry || !exits.some((o) => o?.parentClientOrderKey)) return null;
  return { entry, exits };
}

export function entryWithExitsProblem({ entry, exits }: EntryWithExits): string | null {
  if (entry.trigger || entry.parentClientOrderKey) return 'the first of the orders signed together is the entry its exits close';
  if (entry.reduceOnly) return 'a reduce-only order opens nothing, so it carries no take profit or stop loss';
  const roles = new Set<VenueTrigger['role']>();
  for (const exit of exits) {
    if (!exit.trigger || exit.parentClientOrderKey !== entry.clientOrderKey)
      return 'every order signed with an entry is a take profit or a stop loss of that entry';
    if (exit.symbol !== entry.symbol || exit.side === entry.side || !exit.reduceOnly)
      return 'an exit closes its entry: the same market, the other side, reduce-only';
    if (exit.amount !== entry.amount) return 'an exit signed with its entry is for the whole entry';
    if (roles.has(exit.trigger.role)) return 'an entry carries at most one take profit and one stop loss';
    roles.add(exit.trigger.role);
  }
  return null;
}

const ENTRY_LEG = ':entry';

export function actionKeyOfEntry(entryKey: string): string | null {
  return entryKey.endsWith(ENTRY_LEG) ? entryKey.slice(0, -ENTRY_LEG.length) : null;
}

export function exitKeyBesideEntry(entryKey: string, role: VenueTrigger['role']): string | null {
  const actionKey = actionKeyOfEntry(entryKey);
  return actionKey === null ? null : `${actionKey}:${role}`;
}

export function exitProtectsNow(order: Pick<UserVenueOrder, 'trigger' | 'waitsForEntry' | 'reduceOnly'>): boolean {
  return order.trigger?.state === 'waiting' && order.reduceOnly && order.waitsForEntry !== true;
}
