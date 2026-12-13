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
