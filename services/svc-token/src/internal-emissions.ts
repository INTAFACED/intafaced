import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier, ServiceBodyBindMode } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { DEFAULT_SERVICE_BODY_BIND_MODE } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { authorizeTokenJobHttp } from './job-hmac.js';

export interface InternalEmissionsDeps {
  readonly internalSecret: string;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly emissionsEnabled: boolean;
  readonly mintNextEpoch: () => Promise<{ epoch: number; minted: Amount }>;
  readonly bodyBind?: ServiceBodyBindMode;
  readonly installRawBody?: boolean;
}

export function registerInternalEmissions(app: FastifyInstance, deps: InternalEmissionsDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  const mode = deps.bodyBind ?? DEFAULT_SERVICE_BODY_BIND_MODE;
  app.post('/internal/emissions/mint-next', async (req, reply) => {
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
    if (!deps.emissionsEnabled) {
      return reply.code(503).send({ error: 'emissions are disabled', code: 'token.emissions_disabled' });
    }
    try {
      const result = await deps.mintNextEpoch();
      return { epoch: result.epoch, minted: formatAmount(result.minted) };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'mint failed';
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'token.mint_failed';
      if (code === 'token.epoch_too_early') {
        const retryAfterMs = (err as { retryAfterMs?: unknown }).retryAfterMs;
        const retryAfterSec = typeof retryAfterMs === 'number' && retryAfterMs > 0 ? Math.ceil(retryAfterMs / 1000) : undefined;
        if (retryAfterSec !== undefined) reply.header('retry-after', String(retryAfterSec));
        return reply.code(429).send({ error: message, code, ...(retryAfterSec !== undefined ? { retryAfterSeconds: retryAfterSec } : {}) });
      }
      return reply.code(400).send({ error: message, code });
    }
  });
}
