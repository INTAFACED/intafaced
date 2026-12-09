import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { describe, expect, it, vi } from 'vitest';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { BacktestLake } from './backtest/lake.js';
import { createQuantRouter, type QuantRouter } from './router.js';
import { createMemoryQuota } from './quota/memory.js';

/** A plan with every sandbox limit set, so a run here meets the limits a stack run meets (J-algo-dev-12). */
const testQuota = () =>
  createMemoryQuota({
    defaultProfile: 'TEST plan',
    sandbox: { wall_clock_ms: 5_000n, memory_bytes: 1_000_000n, output_bytes: 1_000_000n },
  }).repository;

// This file proves the blank-list refusal. Since OWNER 258 (1) a dev or test process with no env list screens with
// the owner's unsigned rows (packages/config screening.ts), so the file keeps them out to stay on the blank list.
process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const SECRET = 'a-quant-mount-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });

const limits = { maxOps: 5_000, maxSource: 8_000 };

async function mountQuant(router: QuantRouter): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<QuantRouter>['trpcOptions'],
  });
  await app.ready();
  return app;
}

describe('svc-quant mounted request screening', () => {
  it('refuses an authenticated request before loading backtest fills when the sanctions list is unset', async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'on');
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', '');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', '');

    let fillReads = 0;
    const lake: BacktestLake = {
      wired: true,
      fills() {
        fillReads += 1;
        return [
          { ts: '2026-02-01T00:00:00.000Z', symbol: 'BTC-USD', qty: '0.01', price: '50000' },
          { ts: '2026-05-01T00:00:00.000Z', symbol: 'BTC-USD', qty: '0.02', price: '51000' },
        ];
      },
    };
    const router = createQuantRouter({ wired: true, venueVaultSet: false, paperFeeBps: '0', quota: testQuota(), limits, lake });
    const app = await mountQuant(router);
    const principal = {
      sub: '11111111-1111-4111-8111-111111111111',
      userId: '11111111-1111-4111-8111-111111111111',
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['quant:read'],
      tier: 'none',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
    } satisfies Parameters<typeof encodePrincipal>[0];
    const raw = encodePrincipal(principal);

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/trpc/backtest.run',
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
          'x-intafaced-region': 'DE',
        },
        payload: {
          strategyId: 'alpha',
          symbol: 'BTC-USD',
          walkForward: {
            inSampleFrom: '2026-01-01T00:00:00.000Z',
            inSampleTo: '2026-04-01T00:00:00.000Z',
            outOfSampleFrom: '2026-04-01T00:00:00.000Z',
            outOfSampleTo: '2026-07-01T00:00:00.000Z',
          },
          outOfSampleStatus: 'passed',
          costModel: {
            fees: { kind: 'venue-schedule', source: 'fixture:fees' },
            slippage: { kind: 'order-book-replay', source: 'fixture:depth' },
            latency: { kind: 'measured-distribution', source: 'fixture:latency' },
          },
          strategyVariantCount: 1,
          environment: 'backtest',
        },
      });
      const body = response.json() as { error?: { message?: string; data?: { code?: string; httpStatus?: number } } };
      expect(response.statusCode).toBe(403);
      expect(body.error?.data).toMatchObject({ code: 'FORBIDDEN', httpStatus: 403 });
      expect(body.error?.message).toContain('Sanctions screening list is unset');
      expect(body.error?.message).toContain('INTAFACED_SCREENING_FAIL_CLOSED');
      expect(fillReads).toBe(0);
    } finally {
      await app.close();
      vi.unstubAllEnvs();
    }
  });
});
