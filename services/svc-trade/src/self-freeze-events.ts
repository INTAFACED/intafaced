import { MemorySeenStore, idempotent, type EventBus, type SeenStore, type Subscription } from '@intafaced/events';
import { sleep } from '@intafaced/contracts/sleep';
import type { LiveRuns } from './quant/live-run/live-runs.js';
import type { RecurringBuys } from './recurring/recurring-buys.js';
import type { AgentOrders } from './venue/agent-orders.js';
import type { OwnAgentTrading } from './venue/own-agent-trading.js';
import type { VenueProtections } from './venue/protections.js';
import type { VenueSpotConditionals } from './venue/spot-conditionals.js';
import type { VenueAlgoOrders } from './venue/venue-algo.js';

export interface SelfFreezeConsumers {
  readonly liveRuns: Pick<LiveRuns, 'applySelfFreeze'> | null;
  readonly agentOrders: Pick<AgentOrders, 'applySelfFreeze'> | null;
  readonly ownAgentTrading: Pick<OwnAgentTrading, 'applySelfFreeze'> | null;
  readonly recurringBuys?: Pick<RecurringBuys, 'applySelfFreeze'> | null;
  readonly venueProtections?: Pick<VenueProtections, 'applySelfFreeze'> | null;
  readonly venueSpotConditionals?: Pick<VenueSpotConditionals, 'applySelfFreeze'> | null;
  readonly venueAlgo?: Pick<VenueAlgoOrders, 'applySelfFreeze'> | null;
}

async function applySelfFreeze(
  consumers: SelfFreezeConsumers,
  { userId, since }: { userId: string; since: string },
  by: 'owner' | 'us',
): Promise<void> {
  const parts: Array<Promise<unknown> | undefined> = [
    consumers.liveRuns?.applySelfFreeze(userId, new Date(since)),
    consumers.agentOrders?.applySelfFreeze(userId),
    consumers.ownAgentTrading?.applySelfFreeze(userId),
    consumers.recurringBuys?.applySelfFreeze(userId),
  ];
  // It hands the stops it holds to the exchange before it ends its key. Coins that wait for a price and orders sent in parts sign with the same
  // one, so neither ends it before that.
  const protections = Promise.resolve(consumers.venueProtections?.applySelfFreeze(userId));
  const stopsAreOver = protections.catch(() => undefined);
  const coins = stopsAreOver.then(() => consumers.venueSpotConditionals?.applySelfFreeze(userId, by === 'owner' ? new Date(since) : null));
  parts.push(protections, consumers.venueAlgo?.applySelfFreeze(userId, stopsAreOver), coins);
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
    idempotent(async (payload) => applySelfFreeze(consumers, payload, 'owner'), store, 'svc-trade'),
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
    idempotent(async (payload) => applySelfFreeze(consumers, payload, 'us'), store, 'svc-trade'),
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
    idempotent(async (payload) => applySelfFreeze(consumers, payload, 'us'), store, 'svc-trade'),
    { durable: 'trade-staff-account-freeze' },
  );
}

/**
 * Until every freeze that came while this service was away has been read. Whoever trades by itself starts after it: a freeze that was lifted again by
 * then still ends it, and nobody else would say so. False: some still wait after `withinMs`. One that fails again and again holds nobody else back,
 * and what is open has to be watched.
 */
export async function caughtUp(
  words: readonly Pick<Subscription, 'behind'>[],
  { withinMs, everyMs = 100 }: { readonly withinMs: number; readonly everyMs?: number },
): Promise<boolean> {
  for (let waited = 0; waited <= withinMs; waited += everyMs) {
    const left = await Promise.all(words.map(async (one) => one.behind())).catch(() => [1]);
    if (left.every((count) => count === 0)) return true;
    await sleep(everyMs);
  }
  return false;
}
