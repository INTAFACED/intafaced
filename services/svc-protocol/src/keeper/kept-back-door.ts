import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { NotWith } from './which-wallet.js';
import type { Held } from './while-frozen.js';

export const KEPT_BACK_PATH = '/internal/protected-account/kept-back';
/** The wallet of a test stack signs and sends by itself. */
const CALLERS: ReadonlySet<string> = new Set(['local-test-stack']);

const asked = z.object({
  userId: z.string().uuid(),
  chainId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  from: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  data: z
    .string()
    .regex(/^0x(?:[0-9a-fA-F]{2})*$/)
    .max(32_768),
});

/** Whether a call to a protected account has to stay here because somebody froze their account, or because that wallet can't be the
 * account's yet. A wallet that sends without `protectedAccount.send` asks right before it does. */
export function registerKeptBackDoor(
  app: FastifyInstance,
  deps: {
    readonly open: boolean;
    readonly secret: string | undefined;
    readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
    readonly keptBack: (userId: string, call: { chainId: number; from: string; data: string }) => Promise<Held | NotWith | null>;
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
    scope.post(KEPT_BACK_PATH, async (req, reply) => {
      if (!deps.open)
        return reply.code(404).send({ error: 'no protected account stands here', code: 'protocol.protected_account_unavailable' });
      const caller = callerOf(req);
      if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'protocol.unauthenticated' });
      if (!CALLERS.has(caller))
        return reply.code(403).send({ error: 'only a wallet that sends by itself asks this', code: 'protocol.kept_back_forbidden' });
      const body = asked.safeParse(req.body);
      if (!body.success)
        return reply.code(400).send({ error: 'it takes userId, chainId, from and data', code: 'protocol.kept_back_invalid' });
      const { userId, ...call } = body.data;
      return { held: await deps.keptBack(userId, call) };
    });
  });
}
