/**
 * Final or passing: the one rule for an order our side or the venue refused, for every caller that places one.
 *
 * A final refusal answers the same however often the same order is tried: the venue's own definite no (under its
 * minimum, too little on the account), one of the person's caps, a closed account, a blank owner value. The caller ends
 * that order, with the reason, and moves on; trying it later would only place an old order at its old price. A passing
 * one may clear by itself: the venue down, a read that could not be made just now, the same key still being sent. The
 * caller tries it again. Anything else is not a refusal this rule knows (`null`), and is the caller's failure to treat.
 */
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { AgentAccountError } from './agent-account.js';
import { AgentVenueRefusal } from './agent-orders.js';
import { UserVenueDoorError } from './user-venue-door.js';

export type RefusalFinality = 'final' | 'passing';

/** Codes that say the outcome is not known yet or the key is still in use, whatever their status. */
const PASSING_CODES: ReadonlySet<string> = new Set([
  'idempotency.in_progress',
  'trade.venue_action_unknown',
  'agents.account_action_unknown',
]);

export function refusalFinality(err: unknown): RefusalFinality | null {
  if (err instanceof AgentVenueRefusal) return err.refusal.code === 'venue_down' ? 'passing' : 'final';
  if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? 'passing' : 'final';
  if (err instanceof AgentAccountError || err instanceof UserVenueDoorError) {
    const passing = err.status >= 500 || PASSING_CODES.has(err.code) || /_(unavailable|unreadable)$/.test(err.code);
    return passing ? 'passing' : 'final';
  }
  return null;
}

/** A venue or door refusal the same order will meet again: end it with its reason, never retry it. */
export const isFinalRefusal = (err: unknown): boolean => refusalFinality(err) === 'final';
