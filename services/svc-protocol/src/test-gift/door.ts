import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { TEST_GIFT_STATES } from '@intafaced/contracts/protocol-embedded-wallet';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { TestGiftStore } from './gift.js';

export const TEST_GIFT_PATH = '/internal/test-gift';
const TEST_GIFT_CALLERS: ReadonlySet<string> = new Set(['local-test-stack']);

const reportSchema = z.object({
  userId: z.string().uuid(),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  state: z.enum(TEST_GIFT_STATES),
  retrying: z.boolean(),
  at: z.string().datetime(),
});

function callerOf(req: FastifyRequest, secret: string | undefined, s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode }) {
  if (typeof secret !== 'string' || secret.length === 0) return null;
  try {
    return verifyServiceRequest(req, { verifier: s2s?.verifier, mode: s2s?.mode, legacySecret: secret, bodyBindMode: 'require' }).service;
  } catch {
    return null;
  }
}

export function registerTestGiftDoor(
  app: FastifyInstance,
  deps: { open: boolean; secret: string | undefined; s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode }; store: TestGiftStore },
): void {
  void app.register(async (scope) => {
    retainRawBody(scope);
    scope.post(TEST_GIFT_PATH, async (req, reply) => {
      if (!deps.open) return reply.code(404).send({ error: 'no TEST gift is sent on this stack', code: 'protocol.test_gift_closed' });
      const caller = callerOf(req, deps.secret, deps.s2s);
      if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'protocol.unauthenticated' });
      if (!TEST_GIFT_CALLERS.has(caller))
        return reply.code(403).send({ error: 'only the test stack reports its TEST gift', code: 'protocol.test_gift_forbidden' });
      const body = reportSchema.safeParse(req.body);
      if (!body.success)
        return reply
          .code(400)
          .send({ error: 'a TEST gift report needs userId, address, state, retrying and at', code: 'protocol.test_gift_invalid' });
      const held = await deps.store.report({ ...body.data, address: body.data.address.toLowerCase(), at: new Date(body.data.at) });
      return { ok: true, state: held.state, at: held.at.toISOString() };
    });
  });
}
