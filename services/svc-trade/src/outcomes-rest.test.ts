import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, serviceAuthHeaders, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { createOutcomeMarket } from './outcomes/outcome-market.js';
import { memoryOutcomeCatalogue, registerOutcomesRest } from './outcomes-rest.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'outcomes-rest-edge-secret-long-enough';
const INTERNAL_SECRET = 'outcomes-rest-internal-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';

function signedHeaders(): Record<string, string> {
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

describe('outcome markets REST', () => {
  it.each([
    ['a deadline', { requestDeadline: '2026-08-24T11:30:00.000Z' }],
    ['a self-trade mode', { stpMode: 'cancel_maker' }],
    ['a tag', { tag: 'x' }],
    ['a trigger source', { triggerBy: 'mark' }],
  ])('refuses %s rather than dropping it', async (_name, extra) => {
    const market = createOutcomeMarket({
      id: 'fixture-outcome',
      question: 'Will the fixture condition be met?',
      closeAt: '2026-08-24T12:00:00.000Z',
      settlementAssetId: 'fixture-settlement-asset',
      settlementSource: 'fixture-owner-source',
    });
    const placeOutcomeOrder = vi.fn();
    const app = Fastify();
    registerOutcomesRest(app, {
      edgeSecret: EDGE_SECRET,
      serviceName: 'svc-trade',
      internalSecret: INTERNAL_SECRET,
      catalogue: memoryOutcomeCatalogue([market]),
      placeOutcomeOrder,
      now: () => Date.parse('2026-08-24T11:00:00.000Z'),
    });
    await app.ready();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/outcomes/orders',
      headers: { ...signedHeaders(), 'content-type': 'application/json' },
      payload: { symbol: 'fixture-outcome:YES', side: 'buy', type: 'limit', amount: '2.5', price: '0.4', clientOrderId: 'k-1', ...extra },
    });
    expect(response.statusCode, response.body).toBe(400);
    expect(placeOutcomeOrder).not.toHaveBeenCalled();
    await app.close();
  });

  it('settle requires body-bound HMAC — v1 header-only and tampered payload are 401', async () => {
    const market = createOutcomeMarket({
      id: 'fixture-outcome',
      question: 'Will the fixture condition be met?',
      closeAt: '2026-08-24T12:00:00.000Z',
      settlementAssetId: 'fixture-settlement-asset',
      settlementSource: 'fixture-owner-source',
    });
    const settleMarket = vi.fn(async () => undefined);
    const app = Fastify();
    registerOutcomesRest(app, {
      edgeSecret: EDGE_SECRET,
      serviceName: 'svc-trade',
      internalSecret: INTERNAL_SECRET,
      catalogue: memoryOutcomeCatalogue([market]),
      settleMarket,
    });
    await app.ready();
    const body = JSON.stringify({
      marketId: market.id,
      settlementSource: market.settlementSource,
      result: 'yes',
      settlementId: 'settle-fixture-1',
    });
    const v1 = await app.inject({
      method: 'POST',
      url: '/api/v1/outcomes/settle',
      headers: { 'content-type': 'application/json', ...serviceAuthHeaders('svc-outcome-oracle', INTERNAL_SECRET) },
      payload: body,
    });
    expect(v1.statusCode).toBe(401);
    const tampered = await app.inject({
      method: 'POST',
      url: '/api/v1/outcomes/settle',
      headers: {
        'content-type': 'application/json',
        ...serviceAuthHeadersForBody('svc-outcome-oracle', INTERNAL_SECRET, body),
      },
      payload: JSON.stringify({
        marketId: market.id,
        settlementSource: market.settlementSource,
        result: 'no',
        settlementId: 'settle-fixture-1',
      }),
    });
    expect(tampered.statusCode).toBe(401);
    expect(settleMarket).not.toHaveBeenCalled();
    await app.close();
  });
});
