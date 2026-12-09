/**
 * Test-only doors. Not imported by production modules.
 *
 * The futures tests ask the service's real doors what they offer: the tRPC router's mounted procedures, and the
 * private REST app built from its own `registerPrivateRest` with only the deps a test hands it. A test that asks
 * "is this mounted, and what does it answer" calls these instead of reading the router's or the app's source.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import type { AnyRouter } from '@trpc/server';
import type { Principal } from '@intafaced/auth';
import { loadEnv } from '@intafaced/config';
import { partial } from '@intafaced/service-kit/testing';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { tradeEnvSchema, type Env } from '../../env.js';
import { registerPrivateRest, type PrivateRestDeps } from '../../private-rest.js';
import { registerPublicRest, type PublicRestDeps } from '../../public-rest.js';
import { createTradeRouter } from '../../router.js';
import type { TradeService } from '../../spot/trade-service.js';

const DOOR_SECRET = 'dev-only-futures-doors-test-harness-edge-secret';
export const DOOR_USER_ID = '11111111-1111-4111-8111-111111111111';

/** Every procedure path the trade router mounts (`orders.create`, …), with no optional desk wired. */
export function tradeRouterPaths(): string[] {
  const router: AnyRouter = createTradeRouter({} as TradeService);
  return Object.keys(router._def.procedures as Record<string, unknown>).sort();
}

/** A caller of the trade router as an anonymous public client (no principal), with no optional desk wired. */
export function publicTradeCaller(trade: TradeService = {} as TradeService) {
  const context = createEdgeContext({ secret: DOOR_SECRET, serviceName: 'svc-trade' });
  return createTradeRouter(trade).createCaller(context({ headers: {}, id: 'req-futures-door' }));
}

/**
 * The service's env as its own schema parses it, with `unset` keys removed from the process env and `set` keys given.
 * What the host reads for a variable nobody set is the schema's answer here.
 */
export function tradeEnvWith(set: Record<string, string> = {}, unset: readonly string[] = []): Env {
  const source: Record<string, unknown> = { ...process.env };
  for (const key of [...unset, ...Object.keys(set)]) delete source[key];
  Object.assign(source, set);
  return loadEnv(tradeEnvSchema, source);
}

/** Signed edge headers for one trading user with read and write scopes. */
export function doorHeaders(userId: string = DOOR_USER_ID): Record<string, string> {
  const principal = {
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
  const encoded = encodePrincipal(principal);
  return {
    'x-intafaced-principal': encoded,
    'x-intafaced-principal-sig': signPrincipalHeader(encoded, DOOR_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

/** The public REST app as `registerPublicRest` builds it, over no markets unless the test names some. */
export async function publicRestDoor(deps: Partial<PublicRestDeps> = {}): Promise<FastifyInstance> {
  const app = Fastify();
  registerPublicRest(app, {
    markets: async () => [],
    marketBySymbol: async () => null,
    depth: async () => ({ bids: [], asks: [], sequence: 0 }),
    publicTape: async () => [],
    candles: async () => [],
    now: () => 1_700_000_000_000,
    ...deps,
  });
  await app.ready();
  return app;
}

/** The private REST app as `registerPrivateRest` builds it, with only the deps the test names. */
export async function privateRestDoor(deps: Partial<PrivateRestDeps> = {}): Promise<FastifyInstance> {
  const app = Fastify();
  registerPrivateRest(app, partial<PrivateRestDeps>({ edgeSecret: DOOR_SECRET, serviceName: 'svc-trade', ...deps }));
  await app.ready();
  return app;
}
