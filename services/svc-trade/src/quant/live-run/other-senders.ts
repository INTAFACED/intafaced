import type { RecurringStore } from '../../recurring/store.js';
import type { RecurringBuys } from '../../recurring/recurring-buys.js';
import type { AgentOrders } from '../../venue/agent-orders.js';
import type { PlanStore } from '../../venue/own-agent-plan-store.js';
import type { OwnAgentPlans } from '../../venue/own-agent-plans.js';
import type { VenueAlgoOrders } from '../../venue/venue-algo.js';
import type { VenueAlgoStore } from '../../venue/venue-algo-store.js';
import type { Other } from './everything-off.js';

const BUYS: ReadonlySet<string> = new Set(['active', 'suspended_insufficient_funds']);
const PARTS: ReadonlySet<string> = new Set(['active', 'sending']);

/**
 * What else opens something for a person without them: buys that repeat, orders sent in parts, the plans of their agents, and assistants with a key.
 * A plan that only guards a position is a way out and stays.
 */
export function otherSenders(deps: {
  readonly buys: { readonly store: Pick<RecurringStore, 'listForUser'>; readonly door: Pick<RecurringBuys, 'pause'> } | null;
  readonly parts: { readonly store: Pick<VenueAlgoStore, 'listForUser'>; readonly door: Pick<VenueAlgoOrders, 'cancel'> } | null;
  readonly plans: { readonly store: Pick<PlanStore, 'runningFor'>; readonly door: Pick<OwnAgentPlans, 'stop'> } | null;
  readonly assistants: Pick<AgentOrders, 'connections' | 'revoke'> | null;
}): readonly Other[] {
  const { buys, parts, plans, assistants } = deps;
  const all: Other[] = [];
  if (buys)
    all.push({
      kind: 'recurring_buy',
      on: async ({ userId }) => (await buys.store.listForUser(userId)).filter((one) => BUYS.has(one.status)).map((one) => one.ruleId),
      stop: (principal, id) => buys.door.pause(principal, id),
    });
  if (parts)
    all.push({
      kind: 'order_in_parts',
      on: async ({ userId }) => (await parts.store.listForUser(userId)).filter((one) => PARTS.has(one.status)).map((one) => one.id),
      stop: (principal, id) => parts.door.cancel(principal, id),
    });
  if (plans)
    all.push({
      kind: 'agent_plan',
      on: async ({ userId }) =>
        (await plans.store.runningFor(userId)).filter(({ rules }) => rules.kind !== 'stop').map((one) => one.agentId),
      stop: (principal, id) => plans.door.stop(principal, id),
    });
  if (assistants)
    all.push({
      kind: 'assistant',
      on: async (principal) => (await assistants.connections(principal)).map((one) => one.keyId),
      stop: (principal, id) => assistants.revoke(principal, id),
    });
  return all;
}
