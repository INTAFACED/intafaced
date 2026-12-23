import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  rawBodyOf,
  retainRawBody,
  router,
  serviceAuthHeaders,
  serviceAuthHeadersForBody,
  serviceProcedure,
  verifyServiceHeaders,
  type ServiceBodyBindMode,
} from '@intafaced/contracts';
import { createIdentityRouter } from '../router.js';
import type { AuthService } from '../auth/auth-service.js';
import type { RankService } from '../rank/rank-service.js';
import { createIdentityRequestContext } from './founder-context.js';

const EDGE = 'a-body-binding-edge-secret-long-enough-0123';
const INTERNAL = 'a-body-binding-service-secret-long-enough';
const VICTIM = '11111111-1111-4111-8111-111111111111';

const award = JSON.stringify({
  userId: VICTIM,
  sourceModule: 'trade',
  action: 'fill',
  xpDelta: 1_000_000,
  idempotencyKey: 'evil-award-0001',
});

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function mount(bodyBindMode?: ServiceBodyBindMode) {
  const awards: unknown[] = [];
  const rank = {
    async awardXp(input: unknown) {
      awards.push(input);
      return { snapshot: { rank: 1, xp: 5n }, applied: true, rankChanged: false };
    },
  } as RankService;
  const identity = createIdentityRouter({} as AuthService, rank, { registrationOpen: true });
  const peek = router({ peek: serviceProcedure.input(z.object({ n: z.number() })).query(({ input }) => ({ n: input.n })) });
  const factory = createIdentityRequestContext({
    secret: EDGE,
    internalSecret: INTERNAL,
    serviceName: 'svc-identity',
    ...(bodyBindMode ? { bodyBindMode } : {}),
  });

  const server = Fastify({ logger: false });
  retainRawBody(server);
  await server.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router: identity, createContext: ({ req }: { req: FastifyRequest }) => factory(req) },
  });
  await server.register(fastifyTRPCPlugin, {
    prefix: '/peek',
    trpcOptions: { router: peek, createContext: ({ req }: { req: FastifyRequest }) => factory(req) },
  });
  for (const mode of ['accept-both', 'require'] as const) {
    server.post(`/raw-${mode}`, async (req, reply) => {
      const verdict = verifyServiceHeaders(req.headers, INTERNAL, { rawBody: rawBodyOf(req), mode });
      return verdict.service ? { accepted: verdict.service } : reply.code(401).send({ rejected: verdict.rejected });
    });
  }
  await server.ready();
  app = server;
  return { server, awards };
}

const json = { 'content-type': 'application/json' };

describe('tRPC serviceProcedure body binding (real HTTP, real plugin)', () => {
  it('REFUSES an empty-body signature replayed against an attacker-chosen body', async () => {
    const { server, awards } = await mount();
    const captured = serviceAuthHeadersForBody('svc-trade', INTERNAL, '');
    const res = await server.inject({ method: 'POST', url: '/trpc/rank.awardXp', headers: { ...json, ...captured }, payload: award });
    expect(res.statusCode).toBe(401);
    expect(awards).toEqual([]);
  });

  it('refuses a v1-style (unbound) call under require, the default', async () => {
    const { server, awards } = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/trpc/rank.awardXp',
      headers: { ...json, ...serviceAuthHeaders('svc-trade', INTERNAL) },
      payload: award,
    });
    expect(res.statusCode).toBe(401);
    expect(awards).toEqual([]);
  });
});

describe('root routes: a body that no retaining parser kept is not "empty"', () => {
  for (const mode of ['accept-both', 'require'] as const) {
    it(`${mode}: text/plain body with a replayed empty-body signature is refused`, async () => {
      const { server } = await mount();
      const res = await server.inject({
        method: 'POST',
        url: `/raw-${mode}`,
        headers: { 'content-type': 'text/plain', ...serviceAuthHeadersForBody('svc-trade', INTERNAL, '') },
        payload: award,
      });
      expect(res.statusCode).toBe(401);
    });
  }
});
