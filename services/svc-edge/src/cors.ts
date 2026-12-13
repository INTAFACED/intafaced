import type { FastifyInstance } from 'fastify';
import { EXPOSED_RESPONSE_HEADERS } from './reply-envelope.js';
import { userCopy } from './user-copy.js';

/**
 * External: Browsers preflight any request carrying `Authorization` and discard a reply without `Access-Control-Allow-Origin`; a wildcard origin cannot be paired with credentials.
 */

const ALLOWED_ORIGINS_ENV = 'EDGE_ALLOWED_ORIGINS';

export const CORS_ENFORCED_ENVS = ['staging', 'prod'] as const;

const DEV_ORIGINS: readonly string[] = ['http://localhost:3100', 'http://127.0.0.1:3100'];

const ALLOWED_METHODS = 'GET, POST, OPTIONS';

const ALLOWED_REQUEST_HEADERS = 'authorization, content-type, idempotency-key, x-api-explorer, intafaced-version';

const PREFLIGHT_MAX_AGE_SECONDS = 600;

export interface OriginAllowlist {
  readonly origins: readonly string[];
  readonly configured: boolean;
  readonly source: string;
  readonly summary: string;
}

class OriginListError extends Error {
  constructor(
    message: string,
    readonly issues: readonly string[],
  ) {
    super(`${message}\n  - ${issues.join('\n  - ')}`);
    this.name = 'OriginListError';
  }
}

function parseOriginList(raw: string | undefined): readonly string[] {
  const trimmed = raw?.trim() ?? '';
  if (trimmed === '') return [];

  const issues: string[] = [];
  const seen = new Set<string>();
  const origins: string[] = [];

  for (const item of trimmed.split(',')) {
    const entry = item.trim();
    if (entry === '') continue;

    if (entry === '*') {
      issues.push(
        `"*" — a wildcard is not an allowlist. It would let any page on the internet read every ` +
          `response this edge produces on behalf of whoever is logged in. List the origins instead.`,
      );
      continue;
    }

    if (entry.toLowerCase() === 'null') {
      issues.push(`"null" — an opaque origin. A sandboxed frame or a local file is not an origin we can vouch for.`);
      continue;
    }

    const normalized = entry.toLowerCase();
    let url: URL;
    try {
      url = new URL(normalized);
    } catch {
      issues.push(`"${entry}" — not a URL. Expected an absolute origin, e.g. "https://app.example.com".`);
      continue;
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      issues.push(`"${entry}" — scheme must be http or https; a browser sends no other kind of origin here.`);
      continue;
    }

    if (url.origin !== normalized) {
      issues.push(`"${entry}" — not an origin. A browser sends "${url.origin}"; use that exact string, with no path or trailing slash.`);
      continue;
    }

    if (seen.has(url.origin)) {
      issues.push(`"${url.origin}" listed more than once — one entry per origin, so there is one line to delete when it is revoked.`);
      continue;
    }

    seen.add(url.origin);
    origins.push(url.origin);
  }

  if (issues.length > 0) {
    throw new OriginListError(`Invalid ${ALLOWED_ORIGINS_ENV}:`, issues);
  }

  return origins;
}

export function edgeOriginAllowlist(env: Record<string, string | undefined> = process.env): OriginAllowlist {
  const configuredOrigins = parseOriginList(env[ALLOWED_ORIGINS_ENV]);
  const appEnv = env.APP_ENV ?? 'dev';
  const enforced = (CORS_ENFORCED_ENVS as readonly string[]).includes(appEnv);

  if (configuredOrigins.length > 0) {
    return {
      origins: configuredOrigins,
      configured: true,
      source: `env:${ALLOWED_ORIGINS_ENV}`,
      summary: `browser origins: ${configuredOrigins.length} allowed [${configuredOrigins.join(', ')}] from ${ALLOWED_ORIGINS_ENV}`,
    };
  }

  if (!enforced) {
    return {
      origins: DEV_ORIGINS,
      configured: false,
      source: 'dev-default',
      summary:
        `browser origins: NOT CONFIGURED — falling back to the development default ` +
        `[${DEV_ORIGINS.join(', ')}] because APP_ENV=${appEnv}. ` +
        `${CORS_ENFORCED_ENVS.join(' and ')} get no default; set ${ALLOWED_ORIGINS_ENV} there.`,
    };
  }

  return {
    origins: [],
    configured: false,
    source: 'unconfigured',
    summary:
      `browser origins: NOT CONFIGURED and APP_ENV=${appEnv} — NO browser origin can call this edge. ` +
      `Every cross-origin call from a front-end will be refused by the browser with a missing ` +
      `Access-Control-Allow-Origin, which looks to a user like the platform being down. ` +
      `This is a closed door, not a boot failure: server-to-server callers and the same-origin shell ` +
      `are unaffected. Supply ${ALLOWED_ORIGINS_ENV}="https://app.example.com,https://…".`,
  };
}

function isCorsSurface(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname === '/health' || pathname === '/ready';
}

export function registerCors(app: FastifyInstance, allowlist: OriginAllowlist): void {
  const allowed = new Set(allowlist.origins);

  app.addHook('onRequest', async (req, reply) => {
    const pathname = req.url.split('?')[0] ?? req.url;
    if (!isCorsSurface(pathname)) return;

    reply.header('vary', 'origin');

    const rawOrigin = req.headers.origin;
    const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;

    if (req.method === 'OPTIONS') {
      if (origin === undefined || !allowed.has(origin)) {
        return reply.code(403).send({ error: userCopy('edge.origin_not_allowed'), code: 'edge.origin_not_allowed' });
      }

      return reply
        .code(204)
        .header('access-control-allow-origin', origin)
        .header('access-control-allow-credentials', 'true')
        .header('access-control-allow-methods', ALLOWED_METHODS)
        .header('access-control-allow-headers', ALLOWED_REQUEST_HEADERS)
        .header('access-control-max-age', String(PREFLIGHT_MAX_AGE_SECONDS))
        .send();
    }

    if (origin === undefined) return;

    if (!allowed.has(origin)) return;

    reply.header('access-control-allow-origin', origin);
    reply.header('access-control-allow-credentials', 'true');
    reply.header('access-control-expose-headers', EXPOSED_RESPONSE_HEADERS.join(', '));
  });
}
