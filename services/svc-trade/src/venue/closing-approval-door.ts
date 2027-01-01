import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { TRADE_CLOSING_APPROVAL } from '@intafaced/contracts/trade-closing-approval-procedures';

const CALLERS: readonly string[] = TRADE_CLOSING_APPROVAL.access.callers;

/** Whether a wallet we made may sign this permission while its person's account is frozen (`closing-key.ts`). The switch off: never. */
export function registerClosingApproval(
  app: FastifyInstance,
  deps: {
    readonly isClosingApproval: (userId: string, asked: { readonly owner: string; readonly digest: string }) => Promise<boolean>;
    readonly secret: string;
    readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode } | undefined;
  },
): void {
  const callerOf = (req: Parameters<typeof verifyServiceRequest>[0]): string | null => {
    if (deps.secret === '') return null;
    try {
      const { verifier, mode } = deps.s2s ?? {};
      return verifyServiceRequest(req, { verifier, mode, legacySecret: deps.secret, bodyBindMode: 'require' }).service;
    } catch {
      return null;
    }
  };
  app.get(TRADE_CLOSING_APPROVAL.path, async (req, reply) => {
    const caller = callerOf(req);
    if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'trade.unauthenticated' });
    if (!CALLERS.includes(caller))
      return reply.code(403).send({ error: 'only the service behind our wallets asks this', code: 'trade.forbidden' });
    const asked = TRADE_CLOSING_APPROVAL.params.safeParse(req.params);
    if (!asked.success)
      return reply.code(400).send({ error: 'it takes a person, a wallet and a hash', code: 'trade.venue_request_invalid' });
    const { userId, owner, digest } = asked.data;
    try {
      return { userId, digest, closes: await deps.isClosingApproval(userId, { owner, digest }) };
    } catch {
      return reply.code(503).send({ error: 'nobody can say it just now', code: 'trade.closing_approval_unavailable' });
    }
  });
}
