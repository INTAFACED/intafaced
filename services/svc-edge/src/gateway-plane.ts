import { hasScope, type Principal, type Scope } from '@intafaced/auth';
import type { KeyRateLimit, RateLimitReason, RouteCost } from '@intafaced/contracts/api-rate-limits';
import { EDGE_API_KEY_RATE_BUCKET, EDGE_RATE_COST } from './hardening.js';
import { routeCost, type KeyCounts } from './rate-bucket.js';
import { userCopy } from './user-copy.js';

const GATEWAY_DIALECTS = {
  trade: 'ccxt',
  pay: 'pay',
} as const;

export type GatewayDoor = keyof typeof GATEWAY_DIALECTS;

function doorForPath(pathname: string): GatewayDoor | null {
  if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) return 'trade';
  if (pathname === '/api/trade' || pathname.startsWith('/api/trade/')) return 'trade';
  if (pathname === '/api/pay' || pathname.startsWith('/api/pay/')) return 'pay';
  return null;
}

function requiredScopeFor(door: GatewayDoor, method: string): Scope {
  const verb = method.toUpperCase();
  const write = verb !== 'GET' && verb !== 'HEAD' && verb !== 'OPTIONS';
  if (door === 'trade') return write ? 'trade:write' : 'trade:read';
  return write ? 'pay:write' : 'pay:read';
}

export interface KeyMetered {
  readonly limit: number;
  readonly remaining: number;
  readonly cost: number;
  readonly resetSeconds: number;
}

export type GatewayDecision =
  | { allow: true; sandbox: boolean; metered?: KeyMetered }
  | {
      allow: false;
      status: number;
      body: Record<string, unknown>;
      limited?: { reason: RateLimitReason; limit: number; cost: number; retryAfterSeconds: number | null };
    };

const PERMISSION_TABLE_DOCS = '/developers/permissions' as const;

function scopeMessage(scope: Scope): string {
  return `Scope "${scope}" is required`;
}

export function scopeRefuseBody(door: GatewayDoor, scope: Scope): Record<string, unknown> {
  const message = scopeMessage(scope);
  if (door === 'trade') {
    return { code: 'PermissionDenied', message, intafacedCode: 'scope.denied', docs: PERMISSION_TABLE_DOCS };
  }
  return {
    error: {
      message,
      data: { code: 'FORBIDDEN', httpStatus: 403, intafacedCode: 'scope.denied', docs: PERMISSION_TABLE_DOCS },
    },
  };
}

export function quotaRefuseBody(
  retryAfterSeconds: number | null,
  reason: RateLimitReason = 'global',
  cost: number = EDGE_RATE_COST,
): Record<string, unknown> {
  return {
    error: userCopy('edge.rate_limited'),
    code: 'edge.rate_limited',
    reason,
    retryAfterSeconds,
    remaining: 0,
    bucket: EDGE_API_KEY_RATE_BUCKET,
    cost,
    docs: RATE_LIMITS_DOCS,
  };
}

const RATE_LIMITS_DOCS = '/developers/rate-limits' as const;

function limitsUnsetBody(code: 'edge.limits_unset' | 'edge.cost_unset' | 'edge.api_key_bearer_required'): Record<string, unknown> {
  return { error: userCopy(code), code, docs: RATE_LIMITS_DOCS };
}

export function sandboxOf(principal: Principal | null): boolean {
  return principal?.key_env === 'sandbox';
}

export type KeyEnvironment = 'live' | 'sandbox';

const SANDBOX_BACKED_DOORS: ReadonlySet<GatewayDoor> = new Set<GatewayDoor>(['pay']);

const SANDBOX_HOST_ENTRY = /^(\[[0-9a-f:.]+\]|[a-z0-9-]+(\.[a-z0-9-]+)*\.?)(:\d{1,5})?$/i;

export function sandboxHostsValid(raw: string | undefined): boolean {
  return (raw ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean)
    .every((h) => SANDBOX_HOST_ENTRY.test(h));
}

function normalizeHost(raw: string | null | undefined): string {
  const h = (raw ?? '').trim().toLowerCase();
  const m = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(h);
  if (!m) return h;
  const name = m[1]!.replace(/\.$/, '');
  const port = m[2];
  return port && port !== '80' && port !== '443' ? `${name}:${port}` : name;
}

export function parseSandboxHosts(raw: string | undefined): ReadonlySet<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((h) => normalizeHost(h))
      .filter(Boolean),
  );
}

function hostEnvironment(host: string | null | undefined, sandboxHosts: ReadonlySet<string>): KeyEnvironment {
  const h = normalizeHost(host);
  return h && sandboxHosts.has(h) ? 'sandbox' : 'live';
}

const ENV_MISMATCH_MESSAGE = 'This key belongs to the other environment';

function envMismatchBody(door: GatewayDoor | null): Record<string, unknown> {
  if (door === 'trade') {
    return { code: 'PermissionDenied', message: ENV_MISMATCH_MESSAGE, intafacedCode: 'env.mismatch' };
  }
  if (door === 'pay') {
    return {
      error: { message: ENV_MISMATCH_MESSAGE, data: { code: 'FORBIDDEN', httpStatus: 403, intafacedCode: 'env.mismatch' } },
    };
  }
  return { error: userCopy('env.mismatch'), code: 'env.mismatch' };
}

export async function decideGateway(input: {
  pathname: string;
  method: string;
  principal: Principal | null;
  buckets: KeyCounts;
  keyRateLimit?: KeyRateLimit | null | undefined;
  costs: readonly RouteCost[];
  now: number;
  host?: string | null;
  sandboxHosts?: ReadonlySet<string>;
}): Promise<GatewayDecision> {
  const door = doorForPath(input.pathname);
  const sandbox = sandboxOf(input.principal);
  const verb = input.method.toUpperCase();
  if (verb === 'OPTIONS') return { allow: true, sandbox };

  if (input.principal) {
    const keyEnv: KeyEnvironment = sandbox ? 'sandbox' : 'live';
    const hostEnv = hostEnvironment(input.host, input.sandboxHosts ?? new Set());
    if (keyEnv !== hostEnv || (sandbox && !(door && SANDBOX_BACKED_DOORS.has(door)))) {
      return { allow: false, status: 403, body: envMismatchBody(door) };
    }
  }
  if (!door) return { allow: true, sandbox };

  const kid = input.principal?.kid;
  if (!kid) return { allow: true, sandbox };

  const needed = requiredScopeFor(door, verb);
  if (!hasScope(input.principal!.scopes, needed)) {
    return { allow: false, status: 403, body: scopeRefuseBody(door, needed) };
  }

  if (input.keyRateLimit === undefined) return { allow: false, status: 401, body: limitsUnsetBody('edge.api_key_bearer_required') };
  const limit = input.keyRateLimit;
  if (!limit) return { allow: false, status: 503, body: limitsUnsetBody('edge.limits_unset') };
  const cost = routeCost(input.costs, verb, input.pathname);
  if (cost === null) return { allow: false, status: 503, body: limitsUnsetBody('edge.cost_unset') };
  const taken = await input.buckets.take(kid, input.principal!.userId, limit, cost, input.now);
  if (!taken.ok) {
    return {
      allow: false,
      status: 429,
      body: quotaRefuseBody(taken.retryAfterSeconds, taken.reason, cost),
      limited: { reason: taken.reason, limit: taken.burst, cost, retryAfterSeconds: taken.retryAfterSeconds },
    };
  }

  return { allow: true, sandbox, metered: { limit: taken.burst, remaining: taken.remaining, cost, resetSeconds: taken.fullInSeconds } };
}
