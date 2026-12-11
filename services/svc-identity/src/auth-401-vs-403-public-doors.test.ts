import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { SERVICE_HEADER, SERVICE_SIGNATURE_HEADER, SERVICE_TIMESTAMP_HEADER, createEdgeContext, rawBodyOf, retainRawBody, verifyServiceHeaders } from '@intafaced/contracts';
import type { AuthService } from './auth/auth-service.js';
import { BOOT_TIMEOUT_MS, bootIdentity } from './boot.testkit.js';
import type { RankService } from './rank/rank-service.js';
import { createIdentityRouter } from './router.js';

const EDGE_SECRET = 'identity-401-vs-403-public-doors-edge-secret-32';
const INTERNAL_SECRET = 'identity-401-vs-403-public-doors-internal-32';
const USER = '11111111-1111-4111-8111-111111111111';
const SUB = '55555555-5555-4555-8555-555555555555';





function blankServiceHmac(): Record<string, string> {
  return {
    [SERVICE_HEADER]: 'svc-trade',
    [SERVICE_TIMESTAMP_HEADER]: String(Math.floor(Date.now() / 1000)),
    [SERVICE_SIGNATURE_HEADER]: '',
  };
}

const auth = {
  async submitKyc() {
    throw new Error('submitKyc must not run');
  },
  async approveKycRecord() {
    throw new Error('approveKycRecord must not run');
  },
  async assertSubAccountOwned() {
    throw new Error('assertSubAccountOwned must not run');
  },
  async getSubAccountOwnership() {
    throw new Error('getSubAccountOwnership must not run');
  },
} as unknown as AuthService;

const rank = {
  async perks() {
    throw new Error('rank.perks must not run');
  },
} as unknown as RankService;

let app: FastifyInstance;

beforeAll(async () => {
  const router = createIdentityRouter(auth, rank, { registrationOpen: true });
  app = Fastify({ logger: false });
  retainRawBody(app);
  const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-identity' });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  app.get<{ Params: { userId: string } }>('/internal/rank/:userId/perks', async (req, reply) => {
    if (
      verifyServiceHeaders(req.headers, INTERNAL_SECRET, {
        rawBody: rawBodyOf(req),
        mode: 'accept-both',
      }).service === null
    ) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    return rank.perks(req.params.userId);
  });
  await app.ready();
}, 20_000);

afterAll(async () => {
  await app.close();
});




describe('401 vs 403 on public / order-like / admin doors', () => {
  it(
    'the booted S2S order-like doors refuse missing and blank HMAC as 401, not a scope miss',
    async () => {
      const booted = await bootIdentity();
      for (const url of [`/internal/rank/${USER}/perks`, `/internal/sub-accounts/${SUB}`]) {
        for (const headers of [undefined, blankServiceHmac()]) {
          const res = await booted.app.inject({ method: 'GET', url, ...(headers ? { headers } : {}) });
          expect(res.statusCode, url).toBe(401);
          expect(res.json(), url).toMatchObject({ code: 'identity.unauthenticated' });
        }
      }
      await booted.app.close();
    },
    BOOT_TIMEOUT_MS,
  );



});
