import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import {
  caughtUp,
  subscribeSelfFreeze,
  subscribeStaffAccountFreeze,
  subscribeSupportAccountFreeze,
  type SelfFreezeConsumers,
} from './self-freeze-events.js';

const USER = '11111111-1111-4111-8111-1111111111d1';
const FREEZE = '44444444-4444-4444-8444-4444444444d1';
const key = (freezeId: string) => `identity.self_freeze.frozen:${freezeId}`;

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
  'venueProtections',
  'venueAlgo',
  'venueSpotConditionals',
] as const;

describe('freezes that came while the service was away', () => {
  afterEach(() => void vi.useRealTimers());
  const words = (...left: (number | Error)[]) => ({
    behind: async () => {
      const next = left.length > 1 ? left.shift() : left[0];
      if (next instanceof Error) throw next;
      return next ?? 0;
    },
  });

  // Catches: a strategy that is let on before the freeze of its person is read, when that one was lifted again by then.
  it('is caught up once every one of them is read, also when the bus did not answer in between', async () => {
    vi.useFakeTimers();
    let isDone: boolean | null = null;
    const waits = caughtUp([words(2, new Error('TEST: away'), 1, 0), words(0)], { withinMs: 1_000 }).then((is) => (isDone = is));
    await vi.advanceTimersByTimeAsync(250);
    expect(isDone).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    await waits;
    expect(isDone).toBe(true);
  });

  // Catches: one freeze that can't be finished, and nobody's open position is watched any more.
  it('goes on after a while when one is never finished', async () => {
    vi.useFakeTimers();
    const waits = caughtUp([words(1)], { withinMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_200);
    expect(await waits).toBe(false);
  });

  it('tells the strategies from when on the account was frozen', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const asked: (Date | null | undefined)[] = [];
    const liveRuns = { applySelfFreeze: async (_userId: string, since?: Date | null) => (asked.push(since), { runs: 0 }) };
    await subscribeSelfFreeze(bus, { liveRuns, agentOrders: null, ownAgentTrading: null });
    await bus.publish('selfFreezeApplied', { userId: USER, freezeId: FREEZE, since: '2026-11-18T06:00:00.000Z' });
    expect(asked).toEqual([new Date('2026-11-18T06:00:00.000Z')]);
  });
});

// Catches: a stop on a coin that stays although it wasn't its owner who froze the account.
it('tells the stops on coins since when their owner froze the account, and nothing of the kind when somebody else did', async () => {
  const bus = new MemoryEventBus('svc-identity');
  const asked: (Date | null)[] = [];
  const consumers = {
    liveRuns: null,
    agentOrders: null,
    ownAgentTrading: null,
    venueSpotConditionals: { applySelfFreeze: async (_userId: string, since: Date | null) => void asked.push(since) },
  };
  await subscribeSelfFreeze(bus, consumers);
  await subscribeSupportAccountFreeze(bus, consumers);
  await subscribeStaffAccountFreeze(bus, consumers);
  const payload = { userId: USER, freezeId: FREEZE, since: '2026-11-18T06:00:00.000Z' };
  for (const word of ['selfFreezeApplied', 'supportAccountFrozen', 'staffAccountFrozen'] as const)
    await bus.publish(word, payload, { idempotencyKey: `${word}:${FREEZE}` });
  expect(asked).toEqual([new Date(payload.since), null, null]);
});

describe("the owner's own freeze event in svc-trade (J-wallet-13 #1)", () => {
  // Catches: the key both sign with is ended while the stops of open trades are still being handed to the exchange.
  it('coins that wait for a price, and the key of orders sent in parts, end after the stops of trades are handed over', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const calls: string[] = [];
    await subscribeSelfFreeze(bus, {
      liveRuns: null,
      agentOrders: null,
      ownAgentTrading: null,
      venueProtections: {
        applySelfFreeze: async () => {
          calls.push('hands over');
          await Promise.resolve();
          calls.push('key ends');
        },
      },
      venueSpotConditionals: { applySelfFreeze: async () => void calls.push('coins') },
      venueAlgo: {
        applySelfFreeze: async (_userId, stopsAreOver) => {
          calls.push('parts stop');
          await stopsAreOver;
          calls.push('parts end the key');
        },
      },
    });
    await bus.publish('selfFreezeApplied', { userId: USER, freezeId: FREEZE, since: '2026-11-18T06:00:00.000Z' });
    expect(calls.slice(0, 3)).toEqual(['hands over', 'parts stop', 'key ends']);
    expect(calls.slice(3).sort()).toEqual(['coins', 'parts end the key']);
  });

  it('revokes in every part for the frozen person, and a second delivery of the same freeze is one revoke', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const { consumers, calls } = recorder();
    await subscribeSelfFreeze(bus, consumers);
    const payload = { userId: USER, freezeId: FREEZE, since: '2026-11-18T06:00:00.000Z' };
    await bus.publish('selfFreezeApplied', payload, { idempotencyKey: key(FREEZE) });
    await bus.publish('selfFreezeApplied', payload, { idempotencyKey: key(FREEZE) });
    expect(calls).toEqual(ALL_NAMES.map((n) => [n, USER]));
  });

  it('a part that fails leaves the event unfinished: every part still ran, and the redelivery finishes it', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const { consumers, calls } = recorder('venueSpotConditionals');
    await subscribeSelfFreeze(bus, consumers);
    const payload = { userId: USER, freezeId: FREEZE, since: '2026-11-18T06:00:00.000Z' };
    await expect(bus.publish('selfFreezeApplied', payload, { idempotencyKey: key(FREEZE) })).rejects.toThrow(/delivered again/);
    expect(calls.map(([name]) => name)).toEqual([...ALL_NAMES]);
    await bus.publish('selfFreezeApplied', payload, { idempotencyKey: key(FREEZE) });
    expect(calls).toHaveLength(ALL_NAMES.length * 2);
    await bus.publish('selfFreezeApplied', payload, { idempotencyKey: key(FREEZE) });
    expect(calls).toHaveLength(ALL_NAMES.length * 2);
  });
});

describe("a support agent's account freeze event in svc-trade (J-support-public-20 #7)", () => {
  it("revokes in every part for the frozen customer, once per freeze, and the owner's own freeze event is not taken for it", async () => {
    const bus = new MemoryEventBus('svc-identity');
    const { consumers, calls } = recorder();
    await subscribeSupportAccountFreeze(bus, consumers);
    const payload = { userId: USER, freezeId: FREEZE, since: '2026-11-24T04:00:00.000Z' };
    const supportKey = `identity.support_account_freeze.frozen:${FREEZE}`;
    await bus.publish('supportAccountFrozen', payload, { idempotencyKey: supportKey });
    await bus.publish('supportAccountFrozen', payload, { idempotencyKey: supportKey });
    expect(calls).toEqual(ALL_NAMES.map((n) => [n, USER]));
  });
});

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
