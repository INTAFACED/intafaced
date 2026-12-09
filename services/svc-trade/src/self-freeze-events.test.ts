import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { subscribeStaffAccountFreeze, type SelfFreezeConsumers } from './self-freeze-events.js';

// J-wallet-13 #1 at svc-trade's edge: identity's `selfFreezeApplied` reaches each of the three places svc-trade keeps an
// agent permission (live runs, agent accounts and their assistant, own-agent allowances), once per freeze. Each part's
// own revoke is proven in its own test (live-runs, agent-orders, own-agent-trading). TEST ids only.

const USER = '11111111-1111-4111-8111-1111111111d1';
const FREEZE = '44444444-4444-4444-8444-4444444444d1';

function recorder(failOnce: keyof SelfFreezeConsumers | null = null) {
  const calls: Array<[string, string]> = [];
  let fail = failOnce;
  const part = (name: keyof SelfFreezeConsumers) => ({
    async applySelfFreeze(userId: string) {
      calls.push([name, userId]);
      if (fail === name) {
        fail = null;
        throw new Error(`TEST: ${name} could not reach the venue`);
      }
      return {} as never;
    },
  });
  const consumers: SelfFreezeConsumers = {
    liveRuns: part('liveRuns'),
    agentOrders: part('agentOrders'),
    ownAgentTrading: part('ownAgentTrading'),
    recurringBuys: part('recurringBuys'),
    venueGrid: part('venueGrid'),
    venueAutoTopUp: part('venueAutoTopUp'),
    venueProtections: part('venueProtections'),
    venueSpotConditionals: part('venueSpotConditionals'),
    venueAlgo: part('venueAlgo'),
  };
  return { consumers, calls };
}

const ALL_NAMES = [
  'liveRuns',
  'agentOrders',
  'ownAgentTrading',
  'recurringBuys',
  'venueGrid',
  'venueAutoTopUp',
  'venueProtections',
  'venueSpotConditionals',
  'venueAlgo',
] as const;

describe("a founder's account freeze event in svc-trade (J-ops-console-04 #1)", () => {
  it('revokes in every part for the frozen customer, once per freeze', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const { consumers, calls } = recorder();
    await subscribeStaffAccountFreeze(bus, consumers);
    const payload = { userId: USER, freezeId: FREEZE, since: '2026-11-29T16:00:00.000Z' };
    const staffKey = `identity.staff_account_freeze.frozen:${FREEZE}`;
    await bus.publish('staffAccountFrozen', payload, { idempotencyKey: staffKey });
    await bus.publish('staffAccountFrozen', payload, { idempotencyKey: staffKey });
    expect(calls).toEqual(ALL_NAMES.map((n) => [n, USER]));
  });
});
