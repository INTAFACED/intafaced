import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { Act, StaysHere } from './while-paused.js';

export const SIGNING_PATH = '/internal/embedded-wallet/stays-here';
/** The wallet of a test stack signs and sends by itself. */
const CALLERS: ReadonlySet<string> = new Set(['local-test-stack']);

const bytes = z
  .string()
  .regex(/^0x(?:[0-9a-fA-F]{2})*$/)
  .max(131_072);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const act = z.discriminatedUnion('is', [
  z.object({
    is: z.literal('transaction'),
    chainId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    from: address,
    to: address,
    value: z.string().regex(/^0x[0-9a-fA-F]{0,64}$/),
    data: bytes,
  }),
  z.object({ is: z.literal('typed'), primaryType: z.string().max(200), types: z.record(z.string(), z.unknown()) }),
  z.object({ is: z.literal('message') }),
  z.object({ is: z.literal('key') }),
]) satisfies z.ZodType<Act>;
const asked = z.object({ userId: z.uuid(), ticketAt: z.number().int().nonnegative().nullable(), act });

/** Whether something that a wallet we made is asked to sign has to stay here. A wallet that signs by itself asks right before it does. */
export function registerSigningDoor(
  app: FastifyInstance,
  deps: {
    readonly secret: string | undefined;
    readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
    readonly staysHere: (userId: string, act: Act, ticketAt: Date | null) => Promise<StaysHere | null>;
  },
): void {
  const callerOf = (req: Parameters<typeof verifyServiceRequest>[0]): string | null => {
    if (!deps.secret) return null;
    try {
      const { verifier, mode } = deps.s2s ?? {};
      return verifyServiceRequest(req, { verifier, mode, legacySecret: deps.secret, bodyBindMode: 'require' }).service;
    } catch {
      return null;
    }
  };
  void app.register(async (scope) => {
    retainRawBody(scope);
    scope.post(SIGNING_PATH, async (req, reply) => {
      const caller = callerOf(req);
      if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'protocol.unauthenticated' });
      if (!CALLERS.has(caller))
        return reply.code(403).send({ error: 'only a wallet that signs by itself asks this', code: 'protocol.signing_forbidden' });
      const body = asked.safeParse(req.body);
      if (!body.success)
        return reply.code(400).send({ error: 'it takes userId, ticketAt and what is to be signed', code: 'protocol.signing_invalid' });
      const { userId, ticketAt } = body.data;
      return { held: await deps.staysHere(userId, body.data.act, ticketAt === null ? null : new Date(ticketAt)) };
    });
  });
}
