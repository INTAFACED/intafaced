import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type LeadListingRead = (userId: string) => Promise<{ readonly state: string; readonly assets: readonly string[] } | null>;

function callerOf(req: FastifyRequest, secret: string, s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode }): string | null {
  if (typeof secret !== 'string' || secret.length === 0) return null;
  try {
    return verifyServiceRequest(req, { verifier: s2s?.verifier, mode: s2s?.mode, legacySecret: secret, bodyBindMode: 'require' }).service;
  } catch {
    return null;
  }
}

export function registerLeadCheck(
  app: FastifyInstance,
  deps: { read: LeadListingRead; secret: string; s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode } },
): void {
  app.post('/internal/copy/lead-check', async (req, reply) => {
    const caller = callerOf(req, deps.secret, deps.s2s);
    if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'trade.unauthenticated' });
    if (caller !== 'svc-identity') {
      return reply.code(403).send({ error: 'the lead check is for the identity service only', code: 'trade.copy_lead_check_forbidden' });
    }
    const userId = (req.body as { userId?: unknown } | null)?.userId;
    if (typeof userId !== 'string' || !UUID.test(userId)) {
      return reply.code(400).send({ error: 'lead check input is invalid', code: 'trade.copy_lead_check_input' });
    }
    try {
      return { asOf: new Date().toISOString(), lead: (await deps.read(userId))?.state === 'listed' };
    } catch {
      return reply.code(503).send({ error: 'lead check unavailable', code: 'trade.copy_lead_check_unavailable' });
    }
  });
}

export type LeadOrderRefusal = { readonly status: number; readonly body: Record<string, string> };
