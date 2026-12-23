import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { AgentKeyCalls } from '@intafaced/contracts';
import { type VenueRefusal } from '@intafaced/venue-contracts';
import { AgentAccountError } from './agent-account.js';
import { AgentVenueRefusal } from './agent-orders.js';
import { InMemoryAgentConnectionStore } from './agent-connection-store.js';
import { AgentActivity, InMemoryAgentOrderCallStore, activityCsv } from './agent-order-calls.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const USER = '11111111-1111-4111-8111-1111111111d1';
const OTHER = '11111111-1111-4111-8111-1111111111d2';
const KEY = '22222222-2222-4222-8222-2222222222d1';
const ACCOUNT = '5a5a5a5a-0000-4000-8000-0000000000d1';
const person = (userId = USER) =>
  ({
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-3333333333d3',
    scopes: ['trade:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 600_000),
  }) as Principal;

const LOG: AgentKeyCalls = {
  state: 'found',
  keyId: KEY,
  asOf: '2026-11-13T10:00:05.000Z',
  calls: [
    {
      requestId: 'r4',
      method: 'POST',
      path: '/api/v1/venue/agent/orders',
      status: 422,
      errorCode: null,
      outsideIpList: false,
      at: '2026-11-13T10:00:04.000Z',
    },
    {
      requestId: 'r3',
      method: 'POST',
      path: '/api/bank/trpc/cards.threeDS.answer',
      status: 403,
      errorCode: null,
      outsideIpList: false,
      at: '2026-11-13T10:00:03.000Z',
    },
    {
      requestId: 'r2',
      method: 'GET',
      path: '/api/v1/venue/balances',
      status: 403,
      errorCode: null,
      outsideIpList: false,
      at: '2026-11-13T10:00:02.000Z',
    },
    {
      requestId: 'r1',
      method: 'POST',
      path: '/api/v1/venue/agent/orders',
      status: 200,
      errorCode: null,
      outsideIpList: false,
      at: '2026-11-13T10:00:01.000Z',
    },
  ],
};

async function world(answer: AgentKeyCalls | null = LOG) {
  const connections = new InMemoryAgentConnectionStore();
  await connections.connectOnce({
    keyId: KEY,
    userId: USER,
    accountId: ACCOUNT,
    createdAt: new Date('2026-11-13T09:00:00Z'),
    endedAt: null,
  });
  const log = new InMemoryAgentOrderCallStore();
  const asked: string[] = [];
  const activity = new AgentActivity({
    connections,
    log,
    calls: {
      async calls(userId, keyId, limit) {
        asked.push(`${userId}/${keyId}/${limit}`);
        return answer;
      },
    },
    now: () => new Date('2026-11-13T10:00:05Z'),
  });
  return { activity, log, asked };
}

const refusal = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AgentAccountError);
  return err as AgentAccountError;
};

describe('AgentActivity (J-agents-21 #11)', () => {
  it("another person's record under the key's request id is never shown", async () => {
    const { activity } = await world();
    await activity.record({
      requestId: 'r1',
      keyId: KEY,
      userId: OTHER,
      clientOrderId: 'theirs',
      venueOrderId: 'v-1',
      code: null,
      at: new Date(TEST_NOW_MS),
    });
    const view = await activity.list(person(), KEY);
    expect(view.rows.find((r) => r.requestId === 'r1')?.order).toBeNull();
  });

  it("a key the person never connected is not found, and anyone else's connection the same; identity is not asked", async () => {
    const { activity, asked } = await world();
    expect((await refusal(activity.list(person(OTHER), KEY))).status).toBe(404);
    expect((await refusal(activity.list(person(), '22222222-2222-4222-8222-2222222222ff'))).code).toBe('agents.key_not_connected');
    expect((await refusal(activity.list(person(), 'nope'))).status).toBe(404);
    expect(asked).toEqual([]);
  });

  it("identity's log unread is a refusal, never an empty Activity; its none is not found", async () => {
    expect((await refusal((await world(null)).activity.list(person(), KEY))).code).toBe('agents.activity_read_unavailable');
    expect((await refusal((await world({ state: 'none' })).activity.list(person(), KEY))).status).toBe(404);
  });

  it("the assistant's own key can't read the Activity: the person's session only", async () => {
    const { activity } = await world();
    await expect(activity.list({ ...person(), kid: KEY } as Principal, KEY)).rejects.toThrow();
  });

  it('the export holds the same rows in the same order, a header first, and a formula-looking cell as text', async () => {
    const { activity } = await world();
    await activity.record({
      requestId: 'r1',
      keyId: KEY,
      userId: USER,
      clientOrderId: 'buy-1',
      venueOrderId: '=v-9',
      code: null,
      at: new Date(TEST_NOW_MS),
    });
    const view = await activity.list(person(), KEY);
    const lines = activityCsv(view.rows).trimEnd().split('\n');
    expect(lines[0]).toBe('Time,Tool,Outcome,Status,Code,Order id,Venue order id,Request id');
    expect(lines.slice(1).map((l) => l.split(',').at(-1))).toEqual(view.rows.map((r) => r.requestId));
    expect(lines[1]).toBe('2026-11-13T10:00:04.000Z,place_order,Refused,422,,,,r4');
    expect(lines[4]).toBe("2026-11-13T10:00:01.000Z,place_order,Accepted,200,,buy-1,'=v-9,r1");
  });
});

// Catches: an assistant told that the exchange refused an order our own service never sent (#16862).
it('says the venue refused an order only when the venue did', () => {
  const said = (refusal: VenueRefusal) => new AgentVenueRefusal(refusal, 'TEST venue', 'k').message;
  const venueId = 'test-venue-sim';
  expect(said({ venueId, code: 'never_sent', detail: 'it expired' })).toBe('the order was not sent: it expired');
  expect(said({ venueId, code: 'order_final', detail: 'already filled' })).toBe('TEST venue refused the order: already filled');
});
