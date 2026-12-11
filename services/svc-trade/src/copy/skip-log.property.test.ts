import fc from 'fast-check';
import { VenueRefusalError, type VenueRefusalCode } from '@intafaced/venue-contracts';
import { describe, expect, it } from 'vitest';
import { AgentAccountError, type AgentAccountCode } from '../venue/agent-account.js';
import { AgentVenueRefusal } from '../venue/agent-orders.js';
import { UserVenueDoorError, type UserVenueDoorCode } from '../venue/user-venue-door.js';
import { copySkipReasonFor, isCopySkipRefusal } from './skip-log.js';

/** Venue answers: only `venue_down` is a passing one, every other code is the venue's own definite no. */
const VENUE_CODES: readonly VenueRefusalCode[] = [
  'venue_down',
  'insufficient_balance',
  'order_below_venue_min',
  'order_above_venue_max',
  'market_closed',
  'agent_cap_exceeded',
  'venue_rejected',
];
/** The follower's copy account: caps, closed accounts and blank owner values are final; reads that failed are passing. */
const ACCOUNT_CODES: readonly AgentAccountCode[] = [
  'agents.order_size_cap_exceeded',
  'agents.order_cap_exceeded',
  'agents.account_cap_exceeded',
  'agents.daily_loss_cap_reached',
  'agents.account_not_open',
  'agents.account_ceiling_unset',
  'agents.key_read_unavailable',
  'agents.account_action_unknown',
  'trade.account_frozen_self',
  'trade.freeze_unavailable',
];
/** The venue door: the daily loss limit, a restriction, a slippage cap, and doors that could not read. */
const DOOR_CODES: readonly UserVenueDoorCode[] = [
  'trade.daily_loss_limit_reached',
  'trade.daily_loss_unreadable',
  'trade.account_restricted',
  'trade.slippage_above_cap',
  'trade.instant_over_cap',
  'trade.paid_signatures_unavailable',
  'trade.venue_action_unknown',
  'idempotency.in_progress',
];

const PASSING_CODES = new Set(['idempotency.in_progress', 'trade.venue_action_unknown', 'agents.account_action_unknown']);
const CAP_CODES = new Set(['agents.order_size_cap_exceeded', 'agents.order_cap_exceeded', 'agents.account_cap_exceeded']);
/** Every refusal saying the follower's own daily loss limit or a freeze holds the copy back, counted or not. */
const RISK_CODES = new Set([
  'agents.daily_loss_cap_reached',
  'trade.daily_loss_limit_reached',
  'trade.daily_loss_unreadable',
  'trade.account_restricted',
  'trade.account_frozen_self',
]);

type Case = { readonly err: Error; readonly final: boolean; readonly reason: string };

const venueCase = fc.record({ code: fc.constantFrom(...VENUE_CODES), agent: fc.boolean() }).map(({ code, agent }): Case => {
  const refusal = { venueId: 'hl-testnet', code, detail: 'refused' };
  const err = agent ? new AgentVenueRefusal(refusal, 'Hyperliquid', 'copy:f1:fill-1') : new VenueRefusalError(refusal);
  return { err, final: code !== 'venue_down', reason: code === 'insufficient_balance' ? 'insufficient_funds' : 'refused' };
});

function accountOrDoor(code: string, status: number, err: Error): Case {
  const passing = status >= 500 || PASSING_CODES.has(code) || /_(unavailable|unreadable)$/.test(code);
  const reason = CAP_CODES.has(code) ? 'max_copy_total' : RISK_CODES.has(code) ? 'risk_control' : 'refused';
  return { err, final: !passing, reason };
}

const status = fc.oneof(fc.integer({ min: 400, max: 499 }), fc.integer({ min: 500, max: 599 }));
const accountCase = fc
  .record({ code: fc.constantFrom(...ACCOUNT_CODES), status })
  .map(({ code, status }) => accountOrDoor(code, status, new AgentAccountError(code, 'refused', status)));
const doorCase = fc
  .record({ code: fc.constantFrom(...DOOR_CODES), status })
  .map(({ code, status }) => accountOrDoor(code, status, new UserVenueDoorError('refused', code, status)));

describe('copy refusal handling (copy-trading-failure-handling, #12976, #13563)', () => {
  // Catches: a venue, copy-account or venue-door refusal that is final for its fill not being a skip (so the copy driver
  // rethrows it, never moves its cursor and stops copying for good), and a daily-loss refusal logged as a plain refusal
  // instead of a risk control. Examples pin one error class and one code each; the property draws across the three
  // refusal families, their codes and their 4xx/5xx statuses, so a family or code the skip rule forgot is found.
  it('a final refusal is a skip and a passing one is retried, each with its reason (copy-trading-failure-handling, #12976, #13563)', () => {
    fc.assert(
      fc.property(fc.oneof(venueCase, accountCase, doorCase), ({ err, final, reason }) => {
        expect(isCopySkipRefusal(err)).toBe(final);
        expect(copySkipReasonFor(err)).toBe(reason);
      }),
      { numRuns: 300, includeErrorInReport: true },
    );
  });
});
