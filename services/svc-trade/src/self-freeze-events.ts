import { MemorySeenStore, idempotent, type EventBus, type SeenStore, type Subscription } from '@intafaced/events';
import type { VenueGrid } from './grid/venue-grid.js';
import type { LiveRuns } from './quant/live-run/live-runs.js';
import type { RecurringBuys } from './recurring/recurring-buys.js';
import type { AgentOrders } from './venue/agent-orders.js';
import type { VenueAutoTopUp } from './venue/auto-top-up.js';
import type { OwnAgentTrading } from './venue/own-agent-trading.js';
import type { VenueProtections } from './venue/protections.js';
import type { VenueSpotConditionals } from './venue/spot-conditionals.js';
import type { VenueAlgoOrders } from './venue/venue-algo.js';

/**
 * The owner froze their own account (J-wallet-13 #1, `selfFreezeApplied`, svc-identity's event). svc-trade stops every
 * agent-signed trading feature and revokes every server-held agent permission at once, not on the next supervisor pass:
 *   · each live strategy run's agent permission (its orders stop, open orders cancelled once, the position kept);
 *   · each assistant connection and the venue agent key of each open agent account (#12's revoke);
 *   · each own-agent allowance;
 *   · recurring buys, spot grid bots (cancelling resting grid orders), auto top-up, engine protections (leaving
 *     venue-resting reduce-only stops untouched), conditional spot orders (cancelling resting venue orders), and venue TWAPs.
 * Every part is safe to repeat (each moves only from the state it expects), and the handler is idempotent by the event's
 * business key (`identity.self_freeze.frozen:<freezeId>`), so a twice-delivered event is one revoke. Each part runs even
 * when another fails; any failure throws after all tried, so the event is delivered again and the rest finished.
 * The doors still read the freeze themselves before they act, so a late or lost event never lets an action through.
 * Nothing is restored on the lift without a new wallet signature on a new key. Moves no money.
 */
export interface SelfFreezeConsumers {
  readonly liveRuns: Pick<LiveRuns, 'applySelfFreeze'> | null;
  readonly agentOrders: Pick<AgentOrders, 'applySelfFreeze'> | null;
  readonly ownAgentTrading: Pick<OwnAgentTrading, 'applySelfFreeze'> | null;
  readonly recurringBuys?: Pick<RecurringBuys, 'applySelfFreeze'> | null;
  readonly venueGrid?: Pick<VenueGrid, 'applySelfFreeze'> | null;
  readonly venueAutoTopUp?: Pick<VenueAutoTopUp, 'applySelfFreeze'> | null;
  readonly venueProtections?: Pick<VenueProtections, 'applySelfFreeze'> | null;
  readonly venueSpotConditionals?: Pick<VenueSpotConditionals, 'applySelfFreeze'> | null;
  readonly venueAlgo?: Pick<VenueAlgoOrders, 'applySelfFreeze'> | null;
}

async function applySelfFreeze(consumers: SelfFreezeConsumers, userId: string): Promise<void> {
  const parts: Array<Promise<unknown> | undefined> = [
    consumers.liveRuns?.applySelfFreeze(userId),
    consumers.agentOrders?.applySelfFreeze(userId),
    consumers.ownAgentTrading?.applySelfFreeze(userId),
    consumers.recurringBuys?.applySelfFreeze(userId),
    consumers.venueGrid?.applySelfFreeze(userId),
    consumers.venueAutoTopUp?.applySelfFreeze(userId),
    consumers.venueProtections?.applySelfFreeze(userId),
    consumers.venueSpotConditionals?.applySelfFreeze(userId),
    consumers.venueAlgo?.applySelfFreeze(userId),
  ];
  const failed = (await Promise.allSettled(parts)).filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed.length > 0) {
    throw new Error(
      `the owner's freeze of ${userId} is not finished here (${failed.length} part${failed.length === 1 ? '' : 's'} failed: ${failed
        .map((f) => (f.reason instanceof Error ? f.reason.message : String(f.reason)))
        .join('; ')}); the event is delivered again`,
    );
  }
}

export async function subscribeSelfFreeze(
  bus: EventBus,
  consumers: SelfFreezeConsumers,
  store: SeenStore = new MemorySeenStore(),
): Promise<Subscription> {
  return bus.subscribe(
    'selfFreezeApplied',
    idempotent(async (payload) => applySelfFreeze(consumers, payload.userId), store, 'svc-trade'),
    { durable: 'trade-self-freeze' },
  );
}

/**
 * A support agent froze the customer's account from their request (J-support-public-20 #7, `supportAccountFrozen`,
 * svc-identity's event). The same revokes as the owner's own freeze, idempotent by the event's business key
 * (`identity.support_account_freeze.frozen:<freezeId>`). Fresh orders already refuse on identity's trading restriction
 * (`trade.account_restricted`) before any of this runs. Nothing is restored when staff lift it. Moves no money.
 */
export async function subscribeSupportAccountFreeze(
  bus: EventBus,
  consumers: SelfFreezeConsumers,
  store: SeenStore = new MemorySeenStore(),
): Promise<Subscription> {
  return bus.subscribe(
    'supportAccountFrozen',
    idempotent(async (payload) => applySelfFreeze(consumers, payload.userId), store, 'svc-trade'),
    { durable: 'trade-support-account-freeze' },
  );
}

/**
 * A founder froze the customer's account on the console (J-ops-console-04 #1, `staffAccountFrozen`, svc-identity's
 * event). The same revokes as the owner's own freeze, idempotent by the event's business key
 * (`identity.staff_account_freeze.frozen:<freezeId>`). Nothing is restored when two founders lift it. Moves no money.
 */
export async function subscribeStaffAccountFreeze(
  bus: EventBus,
  consumers: SelfFreezeConsumers,
  store: SeenStore = new MemorySeenStore(),
): Promise<Subscription> {
  return bus.subscribe(
    'staffAccountFrozen',
    idempotent(async (payload) => applySelfFreeze(consumers, payload.userId), store, 'svc-trade'),
    { durable: 'trade-staff-account-freeze' },
  );
}
