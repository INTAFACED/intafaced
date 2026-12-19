import { VenueRefusalError } from '@intafaced/venue-contracts';
import { AgentAccountError } from './agent-account.js';
import { AgentVenueRefusal } from './agent-orders.js';
import { UserVenueDoorError } from './user-venue-door.js';

type RefusalFinality = 'final' | 'passing';

const PASSING_CODES: ReadonlySet<string> = new Set([
  'idempotency.in_progress',
  'trade.venue_action_unknown',
  'trade.venue_market_busy',
  'agents.account_action_unknown',
]);

function refusalFinality(err: unknown): RefusalFinality | null {
  if (err instanceof AgentVenueRefusal) return err.refusal.code === 'venue_down' ? 'passing' : 'final';
  if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? 'passing' : 'final';
  if (err instanceof AgentAccountError || err instanceof UserVenueDoorError) {
    const passing = err.status >= 500 || PASSING_CODES.has(err.code) || /_(unavailable|unreadable)$/.test(err.code);
    return passing ? 'passing' : 'final';
  }
  return null;
}

export const isFinalRefusal = (err: unknown): boolean => refusalFinality(err) === 'final';
