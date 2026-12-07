/**
 * POST /internal/jobs/webhook-drain
 *
 * The merchant webhook drain's signed job door: one whole drain pass now, the same pass svc-pay's 15 s timer runs,
 * answering what it did. It runs only what the timer runs anyway, so it is open wherever svc-pay runs; a journey uses
 * it to see that a pass had its chance (J-developer-10 #8, #10) without waiting for the timer. Only a signed service
 * call other than svc-edge is answered, so no customer request reaches it.
 */

import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { WebhookDrainResult } from './merchant-webhooks.js';

/**
 * The drain, one pass at a time. `tick` is the timer's: it skips while a pass runs. `pass` is the job door's: it waits
 * out a pass already running, then runs a whole pass of its own, so the pass it reports began after the call and saw
 * everything written before it. A pass that throws rejects `pass`; `tick` hands the error to `onError`.
 */
export function drainPasses<T>(run: () => Promise<T>): { tick(onError: (err: unknown) => void): Promise<T | null>; pass(): Promise<T> } {
  let running: Promise<T> | null = null;
  const start = (): Promise<T> => {
    const current = run();
    running = current;
    void current
      .finally(() => {
        if (running === current) running = null;
      })
      .catch(() => undefined);
    return current;
  };
  return {
    async tick(onError) {
      if (running) return null;
      return start().catch((err: unknown) => {
        onError(err);
        return null;
      });
    },
    async pass() {
      while (running) await running.catch(() => undefined);
      return start();
    },
  };
}

export interface WebhookDrainDoorDeps {
  readonly internalSecret: string;
  /** Per-service keys (S2S v3). Unset: the shared secret alone, as before. */
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode };
  readonly pass: () => Promise<WebhookDrainResult>;
  /** Isolated tests install retention. Production index already called `retainRawBody`. */
  readonly installRawBody?: boolean;
}

export function registerWebhookDrainDoor(app: FastifyInstance, deps: WebhookDrainDoorDeps): void {
  if (deps.installRawBody !== false) retainRawBody(app);

  app.post('/internal/jobs/webhook-drain', async (req, reply) => {
    const caller = verifyServiceRequest(req, {
      verifier: deps.s2s?.verifier,
      mode: deps.s2s?.mode,
      legacySecret: deps.internalSecret,
      bodyBindMode: 'require',
    }).service;
    if (caller === null || caller === 'svc-edge') {
      return reply.code(401).send({ error: 'pay.unauthenticated', message: 'service credentials required' });
    }
    let drained: WebhookDrainResult;
    try {
      drained = await deps.pass();
    } catch (err) {
      req.log.warn({ err }, 'merchant webhook drain pass run by its job door failed');
      return reply.code(500).send({ error: 'pay.webhook_drain_failed', message: 'the drain pass failed; its log line names why' });
    }
    req.log.info({ caller, ...drained }, 'merchant webhook drain pass run by its job door');
    return { ok: true, ...drained };
  });
}
