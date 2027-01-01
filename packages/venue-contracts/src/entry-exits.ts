import { add, compare, ZERO } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenueDescriptor, VenueTrigger } from './user-venue.js';

export interface EntryWithExits {
  readonly entry: PlaceUserOrderIntent;
  readonly exits: readonly PlaceUserOrderIntent[];
}

export function takesExitsWithEntry(venue: Pick<UserVenueDescriptor, 'exitsWithEntry'>): boolean {
  return venue.exitsWithEntry === true;
}

/** Whether one entry can carry more than one take profit here, each for a part of it. */
export function takesSeveralTargets(venue: Pick<UserVenueDescriptor, 'exitsWithEntry' | 'severalTargets'>): boolean {
  return takesExitsWithEntry(venue) && venue.severalTargets === true;
}

export function entryWithExitsOf(orders: readonly PlaceUserOrderIntent[]): EntryWithExits | null {
  const [entry, ...exits] = orders;
  if (!entry || !exits.some((o) => o?.parentClientOrderKey)) return null;
  return { entry, exits };
}

/**
 * Why these orders can't leave as one entry with its exits. The stop is always for the whole entry. `severalTargets`: the venue takes a take profit
 * for a part of it, and several, that together close no more than the entry.
 */
export function entryWithExitsProblem(
  { entry, exits }: EntryWithExits,
  { severalTargets = false }: { readonly severalTargets?: boolean } = {},
): string | null {
  if (entry.trigger || entry.parentClientOrderKey) return 'the first of the orders signed together is the entry its exits close';
  if (entry.reduceOnly) return 'a reduce-only order opens nothing, so it carries no take profit or stop loss';
  const roles = new Set<VenueTrigger['role']>();
  let targets = ZERO;
  for (const exit of exits) {
    if (!exit.trigger || exit.parentClientOrderKey !== entry.clientOrderKey)
      return 'every order signed with an entry is a take profit or a stop loss of that entry';
    if (exit.symbol !== entry.symbol || exit.side === entry.side || !exit.reduceOnly)
      return 'an exit closes its entry: the same market, the other side, reduce-only';
    if (severalTargets && exit.trigger.role === 'take_profit') {
      if (compare(exit.amount, ZERO) <= 0) return 'each take profit closes a part of its entry';
      targets = add(targets, exit.amount);
      if (compare(targets, entry.amount) > 0) return 'the take profits of an entry together close no more than the entry';
      continue;
    }
    if (exit.amount !== entry.amount) return 'an exit signed with its entry is for the whole entry';
    if (roles.has(exit.trigger.role))
      return severalTargets ? 'an entry carries at most one stop loss' : 'an entry carries at most one take profit and one stop loss';
    roles.add(exit.trigger.role);
  }
  return null;
}

const ENTRY_LEG = ':entry';

export const entryKeyOf = (actionKey: string): string => `${actionKey}${ENTRY_LEG}`;

export function actionKeyOfEntry(entryKey: string): string | null {
  return entryKey.endsWith(ENTRY_LEG) ? entryKey.slice(0, -ENTRY_LEG.length) : null;
}

export function exitKeyBesideEntry(entryKey: string, role: VenueTrigger['role']): string | null {
  const actionKey = actionKeyOfEntry(entryKey);
  return actionKey === null ? null : `${actionKey}:${role}`;
}

/**
 * Whether an exit stands now, whichever trade it closes. One that waits for its entry, one that fired and one that failed don't: they were asked for, and
 * protect nothing. The service passes its own order, the app the one it read as text.
 */
export function exitProtectsNow(order: {
  readonly reduceOnly: boolean;
  readonly waitsForEntry?: boolean | undefined;
  readonly trigger?: { readonly state: string } | null | undefined;
}): boolean {
  return order.trigger?.state === 'waiting' && order.reduceOnly && order.waitsForEntry !== true;
}
