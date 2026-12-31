import type { RecurringBuys } from '../../recurring/recurring-buys.js';
import type { AgentOrders } from '../../venue/agent-orders.js';
import type { OwnAgentPlans } from '../../venue/own-agent-plans.js';
import type { VenueSpotConditionals } from '../../venue/spot-conditionals.js';
import type { VenueAlgoOrders } from '../../venue/venue-algo.js';
import type { Other } from './everything-off.js';

/**
 * What else opens something for a person without them: buys that repeat, orders sent in parts, the plans of their agents, assistants with a key,
 * and entries that wait for a price. What only guards a position or closes one is a way out and stays.
 */
export function otherSenders(deps: {
  readonly buys: Pick<RecurringBuys, 'acting' | 'turnOff'> | null;
  readonly parts: Pick<VenueAlgoOrders, 'acting' | 'cancel'> | null;
  readonly plans: Pick<OwnAgentPlans, 'acting' | 'stop'> | null;
  readonly assistants: Pick<AgentOrders, 'acting' | 'revoke'> | null;
  readonly entries: Pick<VenueSpotConditionals, 'buysWaiting' | 'cancelBuy'> | null;
}): readonly Other[] {
  const { buys, parts, plans, assistants, entries } = deps;
  const all: Other[] = [];
  if (buys)
    all.push({ kind: 'recurring_buy', on: ({ userId }) => buys.acting(userId), stop: ({ userId }, id) => buys.turnOff(userId, id) });
  if (parts)
    all.push({ kind: 'order_in_parts', on: ({ userId }) => parts.acting(userId), stop: (principal, id) => parts.cancel(principal, id) });
  if (plans) all.push({ kind: 'agent_plan', on: ({ userId }) => plans.acting(userId), stop: (principal, id) => plans.stop(principal, id) });
  if (assistants)
    all.push({
      kind: 'assistant',
      on: (principal) => assistants.acting(principal),
      stop: (principal, id) => assistants.revoke(principal, id),
    });
  if (entries)
    all.push({
      kind: 'armed_entry',
      on: ({ userId }) => entries.buysWaiting(userId),
      stop: ({ userId }, id) => entries.cancelBuy(userId, id),
    });
  return all;
}
