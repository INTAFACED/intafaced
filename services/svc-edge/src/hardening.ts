import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { userCopy } from './user-copy.js';

const UNTHROTTLED = new Set(['/health', '/ready']);

const EDGE_IP_RATE_BUCKET = 'edge.ip' as const;
export const EDGE_API_KEY_RATE_BUCKET = 'edge.api_key' as const;

export const EDGE_RATE_COST = 1 as const;

const RATE_LIMIT_HEADER = {
  limit: 'x-ratelimit-limit',
  remaining: 'x-ratelimit-remaining',
  reset: 'x-ratelimit-reset',
  retryAfter: 'retry-after',
  bucket: 'x-ratelimit-bucket',
  cost: 'x-ratelimit-cost',
  reason: 'x-ratelimit-reason',
} as const;

type HeaderReply = {
  header(name: string, value: string | number): unknown;
  getHeader?(name: string): unknown;
};

function stampRateLimitDisclosure(reply: HeaderReply): void {
  if (reply.getHeader?.(RATE_LIMIT_HEADER.remaining) === undefined) return;
  if (reply.getHeader?.(RATE_LIMIT_HEADER.bucket) === undefined) {
    reply.header(RATE_LIMIT_HEADER.bucket, EDGE_IP_RATE_BUCKET);
  }
  if (reply.getHeader?.(RATE_LIMIT_HEADER.cost) === undefined) {
    reply.header(RATE_LIMIT_HEADER.cost, EDGE_RATE_COST);
  }
}

export function stampRateLimitRefuseHeaders(
  reply: HeaderReply,
  input: { limit: number; resetSeconds: number | null; bucket: string; cost?: number; reason?: string },
): void {
  reply.header(RATE_LIMIT_HEADER.limit, input.limit);
  reply.header(RATE_LIMIT_HEADER.remaining, 0);
  if (input.resetSeconds !== null) {
    reply.header(RATE_LIMIT_HEADER.reset, input.resetSeconds);
    reply.header(RATE_LIMIT_HEADER.retryAfter, input.resetSeconds);
  }
  reply.header(RATE_LIMIT_HEADER.bucket, input.bucket);
  reply.header(RATE_LIMIT_HEADER.cost, input.cost ?? EDGE_RATE_COST);
  reply.header(RATE_LIMIT_HEADER.reason, input.reason ?? 'global');
}

export function stampKeyMeteredHeaders(
  reply: HeaderReply,
  input: { limit: number; remaining: number; cost: number; bucket: string; resetSeconds: number },
): void {
  reply.header(RATE_LIMIT_HEADER.limit, input.limit);
  reply.header(RATE_LIMIT_HEADER.remaining, input.remaining);
  reply.header(RATE_LIMIT_HEADER.reset, input.resetSeconds);
  reply.header(RATE_LIMIT_HEADER.bucket, input.bucket);
  reply.header(RATE_LIMIT_HEADER.cost, input.cost);
}

export interface RateLimitConfig {
  readonly max: number;
  readonly windowMs: number;
  readonly enabled: boolean;
  readonly trustProxy: boolean;
  readonly sharedBudget?: boolean;
}

export function rateLimitSummary(config: RateLimitConfig): { level: 'info' | 'warn'; summary: string } {
  if (!config.enabled) {
    return {
      level: 'warn',
      summary:
        'rate limit: DISABLED — the front door counts nothing. Every path, including the ' +
        'proxy to svc-identity, accepts requests as fast as a caller can send them. ' +
        'Set EDGE_RATE_LIMIT_ENABLED=true.',
    };
  }

  if (!config.trustProxy) {
    return {
      level: 'warn',
      summary:
        `rate limit: ${config.max} per ${config.windowMs}ms keyed on the DIRECT socket address, ` +
        `because EDGE_TRUST_PROXY is unset. If this deployment sits behind nginx or a load ` +
        `balancer, every caller shares ONE bucket and this limit throttles the whole platform ` +
        `rather than any individual. Set EDGE_TRUST_PROXY to the proxy's address or CIDR.`,
    };
  }

  return {
    level: 'info',
    summary: `rate limit: ${config.max} per ${config.windowMs}ms per client address (proxy headers trusted)`,
  };
}

export interface RateLimitReadiness {
  readonly enabled: boolean;
  readonly max: number | null;
  readonly windowMs: number | null;
  readonly trustProxy: boolean;
  readonly multiReplicaShared: boolean;
  readonly note: string;
}

export interface SharedBudgetTake {
  readonly ok: true;
}

export interface SharedBudgetRefuse {
  readonly ok: false;
  readonly retryAfterSeconds: number;
}

export interface SharedRequestBudget {
  take(callerKey: string, nowMs: number): SharedBudgetTake | SharedBudgetRefuse | null;
}

export class MemorySharedRequestBudget implements SharedRequestBudget {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private readsFail = false;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  failReads(fail: boolean): void {
    this.readsFail = fail;
  }

  take(callerKey: string, nowMs: number): SharedBudgetTake | SharedBudgetRefuse | null {
    if (this.readsFail) return null;
    const existing = this.buckets.get(callerKey);
    if (!existing || existing.resetAt <= nowMs) {
      this.buckets.set(callerKey, { count: 1, resetAt: nowMs + this.windowMs });
      return { ok: true };
    }
    if (existing.count >= this.max) {
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)) };
    }
    existing.count += 1;
    return { ok: true };
  }
}

export function admitCountedOrder(input: {
  readonly budget: SharedRequestBudget;
  readonly callerKey: string;
  readonly nowMs: number;
  readonly place: () => void;
}):
  | { admitted: true }
  | { admitted: false; code: 'edge.rate_limited'; retryAfterSeconds: number }
  | { admitted: false; code: 'edge.rate_unreadable' } {
  const taken = input.budget.take(input.callerKey, input.nowMs);
  if (taken === null) return { admitted: false, code: 'edge.rate_unreadable' };
  if (!taken.ok) return { admitted: false, code: 'edge.rate_limited', retryAfterSeconds: taken.retryAfterSeconds };
  input.place();
  return { admitted: true };
}

export function rateLimitReadiness(config: RateLimitConfig): RateLimitReadiness {
  const shared = config.enabled && config.sharedBudget === true;
  if (!config.enabled) {
    return {
      enabled: false,
      max: null,
      windowMs: null,
      trustProxy: config.trustProxy,
      multiReplicaShared: false,
      note: 'Throttle off — front door counts nothing (EDGE_RATE_LIMIT_ENABLED). Per-replica only; no shared store.',
    };
  }
  return {
    enabled: true,
    max: config.max,
    windowMs: config.windowMs,
    trustProxy: config.trustProxy,
    multiReplicaShared: shared,
    note: shared
      ? 'One shared request budget for every replica that holds the store. An unreadable counter refuses the counted call.'
      : config.trustProxy
        ? 'Per-replica in-process counters; proxy headers trusted for req.ip. Not fleet-wide.'
        : 'Per-replica in-process counters; EDGE_TRUST_PROXY unset — behind a balancer every caller may share ONE bucket.',
  };
}

export async function registerSecurityHeaders(app: FastifyInstance): Promise<void> {
  await app.register(helmet, {
    contentSecurityPolicy: false,
    strictTransportSecurity: false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
  });
}

export async function registerRateLimit(app: FastifyInstance, config: RateLimitConfig): Promise<void> {
  app.addHook('onSend', async (_req, reply) => {
    stampRateLimitDisclosure(reply);
  });

  if (!config.enabled) return;

  await app.register(rateLimit, {
    max: config.max,
    timeWindow: config.windowMs,
    allowList: (req: FastifyRequest) => {
      const pathname = req.url.split('?')[0] ?? req.url;
      return UNTHROTTLED.has(pathname);
    },
    addHeadersOnExceeding: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      error: userCopy('edge.rate_limited'),
      code: 'edge.rate_limited',
      reason: 'global',
      retryAfterSeconds: Math.ceil(Number(context.ttl) / 1000),
      remaining: 0,
      bucket: EDGE_IP_RATE_BUCKET,
      cost: EDGE_RATE_COST,
    }),
  });
}
