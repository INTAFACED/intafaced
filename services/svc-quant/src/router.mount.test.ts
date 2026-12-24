import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { QUANT_SANDBOX_ESCAPE, QUANT_VENUE_VAULT_UNSET } from './errors.js';
import type { BacktestLake } from './backtest/lake.js';
import { createQuantRouter, type QuantRouter } from './router.js';
import { createMemoryQuota } from './quota/memory.js';

const testQuota = () =>
  createMemoryQuota({
    defaultProfile: 'TEST plan',
    sandbox: { wall_clock_ms: 5_000n, memory_bytes: 1_000_000n, output_bytes: 1_000_000n },
  }).repository;
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const SECRET = 'a-quant-mount-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
const anonymous = (region = 'DE') => edgeContext({ headers: { 'x-intafaced-region': region }, id: 'req-anon' });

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

describe('svc-quant mount — sandbox.run', () => {
  it('refuses a network escape rather than running it', async () => {
    const caller = createQuantRouter({ wired: true, venueVaultSet: false, paperFeeBps: '0', quota: testQuota(), limits }).createCaller(
      anonymous(),
    );
    await expect(
      caller.sandbox.run({
        language: 'javascript',
        source: 'fetch("https://evil.example")',
        cash: '10000',
        environment: 'paper',
        idempotencyKey: 'idem-escape',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(QUANT_SANDBOX_ESCAPE),
    });
  });

  it('refuses venue OMS when the vault pin is unset', async () => {
    const caller = createQuantRouter({ wired: true, venueVaultSet: false, paperFeeBps: '0', quota: testQuota(), limits }).createCaller(
      anonymous(),
    );
    await expect(
      caller.sandbox.run({
        language: 'javascript',
        source: 'oms.venueBuy("BTC-USD", "0.01")',
        cash: '10000',
        environment: 'paper',
        idempotencyKey: 'idem-venue',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(QUANT_VENUE_VAULT_UNSET),
    });
  });
});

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
      expiresAt: new Date(TEST_NOW_MS + 60_000),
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
