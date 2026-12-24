import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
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

describe('outcome markets REST', () => {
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
