import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { attachRecurringRestRoutes } from './recurring-rest.js';
import { RecurringError, type RecurringBuys, type RecurringView } from './recurring-buys.js';

const OWNER = { userId: '11111111-1111-4111-8111-111111111111', sid: 's-1', scopes: ['trade:read', 'trade:write'] } as Principal;
const READER = { ...OWNER, scopes: ['trade:read'] } as Principal;

function view(over: Partial<RecurringView> = {}): RecurringView {
  return {
    ruleId: 'rule-1',
    clientRequestId: 'recurring-req-1',
    status: 'active',
    maxInvestment: '30',
    slots: [
      { slot: 1, at: '2026-11-29T07:00:00.000Z', amount: '10', outcome: 'bought', spent: '10', orders: [] },
      { slot: 0, at: '2026-11-28T07:00:00.000Z', amount: '10', outcome: 'bought', spent: '10', orders: [] },
    ],
    ...over,
  } as RecurringView;
}

/** A recurring buy service that records each call and answers what the test sets. */
function fake(answers: Partial<Record<keyof RecurringBuys, (...args: unknown[]) => unknown>> = {}) {
  const calls: Array<[string, unknown[]]> = [];
  const recurring = new Proxy(
    {},
    {
      get:
        (_t, name: string) =>
        async (...args: unknown[]) => {
          calls.push([name, args.slice(1)]);
          const answer = answers[name as keyof RecurringBuys];
          if (!answer) throw new Error(`unexpected call ${name}`);
          return answer(...args);
        },
    },
  ) as RecurringBuys;
  return { recurring, calls };
}

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function mount(recurring: RecurringBuys | null, principal: Principal = OWNER) {
  app = Fastify();
  attachRecurringRestRoutes(app, recurring, {
    requirePrincipal: () => principal,
    requireTradeJurisdiction: () => true,
    regionOf: () => 'DE',
  });
  await app.ready();
}

describe('the recurring buy public API (J-copy-bots-otc-19 #6)', () => {
  it('creates through the web service with the client id as its request key, on venue funding, with the region', async () => {
    const { recurring, calls } = fake({ create: async () => view() });
    await mount(recurring);
    const basket = [{ symbol: 'BTC-USDC', weightPct: '100' }];
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      payload: { clientId: 'recurring-req-1', owner: '0xabc', basket, amount: '10', frequency: 'daily', maxInvestment: '30' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'rule-1', ruleId: 'rule-1' });
    expect(calls).toEqual([
      [
        'create',
        [
          {
            clientRequestId: 'recurring-req-1',
            funding: 'venue',
            owner: '0xabc',
            basket,
            amount: '10',
            frequency: 'daily',
            maxInvestment: '30',
          },
          'DE',
        ],
      ],
    ]);
  });

  it('lists the runs in order, each with its number and status', async () => {
    const { recurring } = fake({ get: async () => view() });
    await mount(recurring);
    const res = await app.inject({ method: 'GET', url: '/api/v1/recurring/rule-1/runs' });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((r: { run: number; outcome: string }) => [r.run, r.outcome])).toEqual([
      [0, 'bought'],
      [1, 'bought'],
    ]);
  });

  it('answers a top-up past the cap 400 with its cap code and data, and a reused key 409', async () => {
    const data = { cap: '100', maxInvestment: '50', asset: 'USDC' };
    const { recurring, calls } = fake({
      topUp: async (_p, input) => {
        if ((input as { amount: string }).amount === '51') throw new RecurringError('past the cap', 'trade.recurring_topup_cap', data);
        throw new RecurringError('other amount', 'trade.recurring_request_conflict');
      },
    });
    await mount(recurring);
    const past = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring/rule-1/top-up',
      payload: { clientId: 'topup-key-1', amount: '51' },
    });
    expect(past.statusCode).toBe(400);
    expect(past.json()).toMatchObject({ intafacedCode: 'trade.recurring_topup_cap', data });
    const reused = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring/rule-1/top-up',
      payload: { clientId: 'topup-key-1', amount: '2' },
    });
    expect(reused.statusCode).toBe(409);
    expect(reused.json().intafacedCode).toBe('trade.recurring_request_conflict');
    expect(calls.map(([name, args]) => [name, args[0]])).toEqual([
      ['topUp', { ruleId: 'rule-1', clientId: 'topup-key-1', amount: '51' }],
      ['topUp', { ruleId: 'rule-1', clientId: 'topup-key-1', amount: '2' }],
    ]);
  });

  it('refuses a write by a read-only key for its scope, calling nothing', async () => {
    const { recurring, calls } = fake();
    await mount(recurring, READER);
    const res = await app.inject({ method: 'POST', url: '/api/v1/recurring/rule-1/stop' });
    expect(res.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('answers 503 trade.recurring_unavailable with no venue connected', async () => {
    await mount(null);
    const res = await app.inject({ method: 'GET', url: '/api/v1/recurring' });
    expect(res.statusCode).toBe(503);
    expect(res.json().intafacedCode).toBe('trade.recurring_unavailable');
  });

  it('refuses a malformed top-up naming the field, calling nothing', async () => {
    const { recurring, calls } = fake();
    await mount(recurring);
    const res = await app.inject({ method: 'POST', url: '/api/v1/recurring/rule-1/top-up', payload: { amount: '5' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.recurring_field_invalid', data: { field: 'clientId' } });
    expect(calls).toEqual([]);
  });
});
