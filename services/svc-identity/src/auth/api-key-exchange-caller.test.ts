import Fastify, { type FastifyRequest } from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { describe, expect, it } from 'vitest';
import { publicProcedure, retainRawBody, router, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { createIdentityRequestContext } from '../controls/founder-context.js';

const INTERNAL = 'synthetic-generic-identity-service-key-long-enough';
const EDGE = 'synthetic-http-read-identity-key-long-enough';

function contextConfig() {
  return {
    secret: 'synthetic-edge-principal-signing-key-long-enough',
    serviceName: 'svc-identity',
    internalSecret: INTERNAL,
    edgeAuthoritySecret: EDGE,
    privateAuthoritySecret: 'synthetic-private-read-identity-key-long-enough',
  };
}

describe('exchange routes accept request material only from svc-edge', () => {

  it('names svc-edge on the agent-key hold only when the edge authority key signs it, alone (J-developer-15 #6)', async () => {
    const createContext = createIdentityRequestContext(contextConfig());
    const routes = router({
      developerKeys: router({ holdAgentAction: publicProcedure.mutation(({ ctx }) => ({ service: ctx.service })) }),
      apiKeys: router({ exchange: publicProcedure.mutation(({ ctx }) => ({ service: ctx.service })) }),
    });
    const app = Fastify();
    retainRawBody(app);
    await app.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: { router: routes, createContext: ({ req }: { req: FastifyRequest }) => createContext(req) },
    });
    try {
      const payload = JSON.stringify({ json: {} });
      const call = (headers: Record<string, string>, url = '/trpc/developerKeys.holdAgentAction', body = payload) =>
        app.inject({ method: 'POST', url, payload: body, headers: { 'content-type': 'application/json', ...headers } });
      expect((await call(serviceAuthHeadersForBody('svc-edge', EDGE, payload))).json()).toMatchObject({
        result: { data: { service: 'svc-edge' } },
      });
      expect((await call({})).json()).toMatchObject({ result: { data: { service: null } } });
      expect((await call(serviceAuthHeadersForBody('svc-edge', INTERNAL, payload))).json()).toMatchObject({
        result: { data: { service: null } },
      });
      expect((await call(serviceAuthHeadersForBody('svc-pay', EDGE, payload))).json()).toMatchObject({
        result: { data: { service: null } },
      });
      const mixed = JSON.stringify({ 0: { json: {} }, 1: { json: {} } });
      const batch = await call(
        serviceAuthHeadersForBody('svc-edge', EDGE, mixed),
        '/trpc/developerKeys.holdAgentAction,apiKeys.exchange?batch=1',
        mixed,
      );
      expect(JSON.stringify(batch.json())).not.toContain('"service":"svc-edge"');
    } finally {
      await app.close();
    }
  });


});
