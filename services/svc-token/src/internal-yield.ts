import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier, ServiceBodyBindMode } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { DEFAULT_SERVICE_BODY_BIND_MODE } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { authorizeTokenJobHttp } from './job-hmac.js';

export interface InternalYieldDeps {
  readonly internalSecret: string;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly yieldJobEnabled: boolean;
  readonly runWindow: (input: { windowId: string }) => Promise<{
    windowId: string;
    distributed: Amount;
    recipients: number;
    skipped: number;
    alreadyPaid: number;
  }>;
  readonly bodyBind?: ServiceBodyBindMode;
  readonly installRawBody?: boolean;
}

function bodyRecord(body: unknown): Record<string, unknown> {
  return body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export function registerInternalYield(app: FastifyInstance, deps: InternalYieldDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  const mode = deps.bodyBind ?? DEFAULT_SERVICE_BODY_BIND_MODE;
  app.post('/internal/yield/run-window', async (req, reply) => {
    const auth = authorizeTokenJobHttp(
      verifyServiceRequest(req, {
        verifier: deps.s2s?.verifier,
        mode: deps.s2s?.mode,
        legacySecret: deps.internalSecret,
        bodyBindMode: mode,
      }).service,
    );
    if (!auth.ok) {
      return reply.code(auth.status).send({ error: auth.error, code: auth.code });
    }
    const body = bodyRecord(req.body);
    if ('sources' in body || 'amount' in body) {
      return reply.code(400).send({
        error: 'Yield job does not accept caller-typed sources',
        code: 'token.yield_job_unset',
      });
    }
    if (!deps.yieldJobEnabled) {
      return reply.code(503).send({
        error: 'Yield aggregation job is unset',
        code: 'token.yield_job_unset',
      });
    }
    const windowId = typeof body.windowId === 'string' ? body.windowId.trim() : '';
    if (!windowId) {
      return reply.code(400).send({ error: 'windowId is required', code: 'token.yield_job_unset' });
    }
    try {
      const result = await deps.runWindow({ windowId });
      return {
        windowId: result.windowId,
        distributed: formatAmount(result.distributed),
        recipients: result.recipients,
        skipped: result.skipped,
        alreadyPaid: result.alreadyPaid,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'yield window failed';
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'token.yield_failed';
      const status = code === 'token.yield_job_unset' ? 503 : 400;
      return reply.code(status).send({ error: message, code });
    }
  });
}
