import { expect, it, vi } from 'vitest';
import Fastify, { type FastifyRequest } from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createPayRouter } from './router.js';
import { assertWithdrawalListLimit, type PayService } from './payment-service.js';
import type { UserMoneyService } from './user-money-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';

// This file proves the blank-list refusal. Since OWNER 258 (1) a dev or test process with no env list screens with
// the owner's unsigned rows (packages/config screening.ts), so the file keeps them out to stay on the blank list.
process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

/**
 * THE MOUNT BOUNDARY, for svc-pay.
 *
 * Not a test of payments maths — `router.test.ts` and the money-path suites own
 * that. What this file protects is the one property mounting `/trpc` depends on:
 *
 *   **reaching the port is not sufficient to become someone.**
 *
 * Context is built the way `index.ts` builds it — through `createEdgeContext`
 * over real request headers — not as a hand-written `Context` literal. A
 * literal would keep passing if the service went back to trusting
 * `JSON.parse(req.headers['x-intafaced-principal'])`, which is the exact bug
 * this boundary exists to prevent.
 *
 * `pay` is `OPEN_FULL` in the jurisdiction matrix: `full` verification is the
 * floor on every merchant procedure, and `admin:treasury` / `trade:withdraw`
 * (both interactive-only) sit on the user-money surface. A forgeable principal
 * is a forgeable merchant and a forgeable withdrawal.
 */

const SECRET = 'a-pay-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-pay' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['pay:read'],
    tier: 'full',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}




const rails = new RailRegistry([new CardSandboxAdapter({ secret: 'pay-mount-test-rail-secret-at-least-32-chars', toleranceSeconds: 300 })]);

function stubPay(overrides: Partial<Record<string, unknown>> = {}) {
  return { ...overrides } as unknown as PayService;
}

function stubMoney(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    listWithdrawals: async (_userId: string, limit?: number) => {
      assertWithdrawalListLimit(limit);
      return [];
    },
    availableBalance: async () => 0n,
    ...overrides,
  } as unknown as UserMoneyService;
}

function router(pay: PayService = stubPay(), money: UserMoneyService = stubMoney()) {
  return createPayRouter(pay, rails, money);
}



it('actual signed HTTP mount refuses blank screening under strict defaults before money work', async () => {
  const oldStrict = process.env.INTAFACED_SCREENING_FAIL_CLOSED;
  const oldList = process.env.INTAFACED_SANCTIONS_REGIONS;
  const oldRegion = process.env.INTAFACED_REGION_FAIL_CLOSED;
  delete process.env.INTAFACED_REGION_FAIL_CLOSED;
  delete process.env.INTAFACED_SCREENING_FAIL_CLOSED;
  delete process.env.INTAFACED_SANCTIONS_REGIONS;
  const balance = vi.fn(async () => ({}));
  const app = Fastify();
  try {
    await app.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router: router(stubPay({ createPayment: balance }), stubMoney()),
        createContext: ({ req }: { req: FastifyRequest }) => edgeContext(req),
      },
    });
    const raw = encodePrincipal(principal({ scopes: ['pay:write'], mfa: true }));
    const response = await app.inject({
      method: 'POST',
      url: '/trpc/payment.create',
      payload: {
        merchantId: '55555555-5555-4555-8555-555555555555',
        amount: '1',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
      },
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
    });
    expect(response.statusCode).toBe(403);
    expect(response.body).toContain('Sanctions screening list is unset');
    expect(balance).not.toHaveBeenCalled();
  } finally {
    await app.close();
    if (oldRegion === undefined) delete process.env.INTAFACED_REGION_FAIL_CLOSED;
    else process.env.INTAFACED_REGION_FAIL_CLOSED = oldRegion;
    if (oldStrict === undefined) delete process.env.INTAFACED_SCREENING_FAIL_CLOSED;
    else process.env.INTAFACED_SCREENING_FAIL_CLOSED = oldStrict;
    if (oldList === undefined) delete process.env.INTAFACED_SANCTIONS_REGIONS;
    else process.env.INTAFACED_SANCTIONS_REGIONS = oldList;
  }
});
