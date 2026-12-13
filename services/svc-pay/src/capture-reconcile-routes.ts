import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { CaptureReconcileError, captureReconcileInputFromBody, type CaptureReconcileMode } from './capture-reconcile.js';
import { PayError, type PayService } from './payment-service.js';

export interface CaptureReconcileRouteDeps {
  readonly internalSecret: string;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly pay: Pick<PayService, 'reconcileAuthorizedCaptures'>;
  readonly mode: CaptureReconcileMode;
  readonly installRawBody?: boolean;
}

export function registerCaptureReconcileRoutes(app: FastifyInstance, deps: CaptureReconcileRouteDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);

  app.post('/internal/jobs/reconcile-authorized-captures', async (req, reply) => {
    if (
      verifyServiceRequest(req, {
        verifier: deps.s2s?.verifier,
        mode: deps.s2s?.mode,
        legacySecret: deps.internalSecret,
        bodyBindMode: 'require',
      }).service === null
    ) {
      return reply.code(401).send({ error: 'pay.unauthenticated', message: 'service credentials required' });
    }
    try {
      const input = captureReconcileInputFromBody(req.body);
      const report = await deps.pay.reconcileAuthorizedCaptures(input, deps.mode);
      if (report.busy) return reply.code(409).send(report);
      return report;
    } catch (err) {
      const code = err instanceof PayError || err instanceof CaptureReconcileError ? err.code : undefined;
      const message = err instanceof Error ? err.message : 'capture reconcile failed';
      if (code === 'pay.capture_reconcile_disabled') {
        return reply.code(409).send({ error: code, message });
      }
      if (code === 'pay.capture_reconcile_batch_limit_unset' || code === 'pay.validation_failed') {
        return reply.code(400).send({ error: code, message });
      }
      throw err;
    }
  });
}
