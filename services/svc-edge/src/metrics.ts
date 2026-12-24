import { Metrics, MODULE_LOCAL, MODULE_UNROUTED, PROMETHEUS_CONTENT_TYPE, methodLabel, statusClass } from '@intafaced/telemetry';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { resolve } from './routes.js';

export type AuthOutcome = 'authenticated' | 'anonymous' | 'refused' | 'none';

const OUTCOMES = new WeakMap<FastifyRequest, AuthOutcome>();

export function markAuthOutcome(req: FastifyRequest, outcome: AuthOutcome): void {
  OUTCOMES.set(req, outcome);
}

function moduleLabel(rawUrl: string): string {
  const pathname = rawUrl.split('?')[0] ?? rawUrl;
  if (!pathname.startsWith('/api/')) return MODULE_LOCAL;
  return resolve(pathname)?.upstream.module ?? MODULE_UNROUTED;
}

export interface MetricsOptions {
  readonly service: string;
  readonly path?: string;
  readonly registry?: Metrics;
  /** With several doors: the figures of all of them, whichever is asked (shared-counts.ts). */
  readonly everywhere?: (() => Promise<ReturnType<Metrics['figures']>>) | undefined;
}

export const METRICS_PATH = '/metrics';

export function registerMetrics(app: FastifyInstance, options: MetricsOptions): Metrics {
  const registry = options.registry ?? new Metrics();
  const path = options.path ?? METRICS_PATH;

  app.addHook('onResponse', async (req: FastifyRequest, reply: FastifyReply) => {
    const seconds = reply.elapsedTime / 1000;

    registry.observe(
      {
        service: options.service,
        module: moduleLabel(req.url),
        method: methodLabel(req.method),
        status: statusClass(reply.statusCode),
        outcome: OUTCOMES.get(req) ?? 'none',
      },
      seconds,
    );
  });

  app.get(path, async (_req, reply) => {
    const all = options.everywhere ? new Metrics().add(await options.everywhere()) : registry;
    return reply.header('content-type', PROMETHEUS_CONTENT_TYPE).send(all.render());
  });

  return registry;
}
