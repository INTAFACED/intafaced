import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier, ServiceBodyBindMode } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { DEFAULT_SERVICE_BODY_BIND_MODE } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { formatAmount } from '@intafaced/ledger-client';
import { PayError, assertCycleListLimit, assertDueSubscriptionsBatchLimit } from '../payment-service.js';
import type { RunReport, SubscriptionService } from './subscription-service.js';

export interface SubscriptionCycleRouteDeps {
  readonly internalSecret: string;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly subscriptions: Pick<SubscriptionService, 'runDueSubscriptions' | 'listCycles'>;
  readonly bodyBind?: ServiceBodyBindMode;
  readonly installRawBody?: boolean;
}

export function registerSubscriptionCycleRoutes(app: FastifyInstance, deps: SubscriptionCycleRouteDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  const journalMode = deps.bodyBind ?? DEFAULT_SERVICE_BODY_BIND_MODE;

  app.post<{ Body: { limit?: number } }>('/internal/jobs/run-due-subscriptions', async (req, reply) => {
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
      const limit = assertDueSubscriptionsBatchLimit(req.body?.limit);
      const report: RunReport = await deps.subscriptions.runDueSubscriptions({ limit });
      return report;
    } catch (err) {
      if (err instanceof PayError) {
        return reply.code(400).send({ error: err.code, message: err.message });
      }
      throw err;
    }
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>('/internal/subscriptions/:id/cycles', async (req, reply) => {
    if (
      verifyServiceRequest(req, {
        verifier: deps.s2s?.verifier,
        mode: deps.s2s?.mode,
        legacySecret: deps.internalSecret,
        bodyBindMode: journalMode,
      }).service === null
    ) {
      return reply.code(401).send({ error: 'pay.unauthenticated', message: 'service credentials required' });
    }
    try {
      const raw = req.query.limit;
      const parsed = raw === undefined || raw === '' ? undefined : Number(raw);
      const limit = assertCycleListLimit(parsed);
      const cycles = await deps.subscriptions.listCycles(req.params.id, { limit });
      return {
        subscriptionId: req.params.id,
        cycles: cycles.map((c) => ({
          occurrence: c.occurrence,
          amount: formatAmount(c.amount),
          status: c.status,
          idempotencyKey: c.idempotencyKey,
          attemptCount: c.attemptCount,
          rejectionCode: c.rejectionCode,
          paymentId: c.paymentId,
          exhausted: c.exhaustedAt !== null,
          settledAt: c.settledAt === null ? null : c.settledAt.toISOString(),
          notifyStatus: c.notifyStatus,
          notifyCode: c.notifyCode,
        })),
      };
    } catch (err) {
      if (err instanceof PayError) {
        return reply.code(err.code === 'pay.subscription_not_found' ? 404 : 400).send({ error: err.code, message: err.message });
      }
      throw err;
    }
  });
}
