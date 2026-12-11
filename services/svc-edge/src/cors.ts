import type { FastifyInstance } from 'fastify';
import { EXPOSED_RESPONSE_HEADERS } from './reply-envelope.js';
import { userCopy } from './user-copy.js';

/**
 * BROWSER ORIGINS — the door `apps/web` has been knocking on since it was built.
 *
 * WHY THIS FILE EXISTS
 *
 * svc-edge sent no CORS headers at all. Not a permissive set — none. There is no
 * `@fastify/cors`, and `apps/web/next.config.ts` declares no rewrite, so the
 * browser talked to `http://localhost:4000` from `http://localhost:3000` as a
 * genuine cross-origin call and refused every answer.
 *
 * That is not a partial outage. `edge-client.ts` attaches `Authorization:
 * Bearer …`, which is not a CORS-safelisted request header, so **every tRPC call
 * this app makes is preflighted** — and a preflight to a server with no CORS
 * layer reaches the catch-all proxy as a bare `OPTIONS`, which no upstream
 * answers usefully. The request never happened. The unauthenticated reads fare
 * no better: `GET /ready` is a simple request that is actually sent, but with no
 * `Access-Control-Allow-Origin` on the reply the browser refuses to hand it to
 * JavaScript. That is the masthead's "PLATFORM UNREACHABLE" — the edge answered
 * 200 and the browser threw it away.
 *
 * So no browser call from `apps/web` to the edge has ever succeeded, and an
 * audit's conclusion follows: a fabricated landing page survived for weeks
 * because the real data path from that app had never worked in a browser. There
 * was nothing to compare a mock against.
 *
 * The vendored shell on `:8090` was never affected — nginx proxies its `/api`
 * same-origin, so no `Origin` header is sent and none of this applies to it.
 * Nothing in this file changes that path, and there is a test saying so.
 *
 * THE SHAPE, AND WHY EACH PART IS SHAPED THAT WAY
 *
 * **An allowlist from configuration, never a wildcard.** The origin we echo is
 * one we were told about; there is no code path that emits `*`. See the
 * credentials note below for why `*` is not merely lazy here but wrong.
 *
 * **`Access-Control-Allow-Credentials: true` only for an exact allowlisted origin.**
 * The refresh token now rides in an httpOnly cookie. A cross-origin customer
 * page on the allowlist must be allowed to send it (`credentials: 'include'`).
 * The header is never paired with `Access-Control-Allow-Origin: *` — this file
 * still has no path that emits `*`. A request with no `Origin` (the customer
 * app behind nginx, curl, server-to-server) gets no CORS headers and no
 * credentials announcement; the cookie is first-party there and does not need
 * this header. A disallowed origin gets neither header.
 *
 * **`OPTIONS` is terminated at the edge and never proxied.** Not "handled before
 * the proxy" — never proxied, on any path, from any origin. A preflight is
 * unauthenticated by necessity (the browser sends it before it will send the
 * `Authorization` header), so it is the one request in the platform that reaches
 * us with no principal and no token, and the only safe amount of it to forward
 * is zero. Two properties fall out:
 *
 *   · It cannot reach anything that mutates, because it cannot reach anything.
 *   · It cannot be used to probe which routes exist. The answer is computed from
 *     the `Origin` header alone, before `resolve()` is ever called, so a
 *     preflight to a real prefix and a preflight to an invented one are byte-for-
 *     byte identical. A CORS layer that 404'd unknown paths would hand any
 *     attacker the route table one guess at a time.
 *
 * **The headers go on refusals too.** A 404 from the route table, a 503 from the
 * operator kill-switch, a 502 from a dead upstream — all of them carry the
 * allow-origin header when the caller's origin is allowed. This is not
 * generosity. A refusal the browser discards is reported in devtools as a CORS
 * error, so during an incident the operator who killed a module would watch the
 * UI say "unreachable" instead of "switched off by the operator". The status
 * code is the message; it has to survive.
 *
 * WHAT IS DELIBERATELY LEFT CLOSED
 *
 *   · `/admin/*` is not a CORS surface. `apps/admin` reaches the edge only from
 *     its own server (`control-plane-client.ts` holds the operator token; the
 *     browser talks to that app's own Next route). Opening the operator control
 *     plane to a browser origin would put `admin:write` — and the ledger freeze —
 *     one XSS away from a page we do not control, to enable a call nobody makes.
 *   · `x-intafaced-*` is absent from the allowed request headers, so a browser
 *     will not even send the edge's own header vocabulary. `stripReserved` in
 *     `principal-exchange.ts` removes it regardless; this is the same rule
 *     enforced one layer earlier, where the caller can see it.
 *   · `Access-Control-Expose-Headers` names exactly three headers, and only beside
 *     an allowed origin's allow-origin header: `x-request-id`, `x-server-received`
 *     and `x-server-sent` (RC-developer-03, `reply-envelope.ts`). Every reply
 *     already carries them; without the grant a browser on an allowed origin
 *     cannot read the id it should quote to support, or the times its clock
 *     check needs. None of them is a secret or names an account. Nothing else is
 *     exposed: not the rate-limit headers, not `x-intafaced-*`, not
 *     `set-cookie` (which no expose list can grant anyway). A disallowed origin
 *     reads nothing at all, so the grant changes nothing for it.
 *   · `DELETE`/`PUT`/`PATCH` are not CORS-allowed methods. That is a browser
 *     preflight rule, not a claim about the proxy. The edge DOES forward
 *     `DELETE /api/v1/orders…` (CCXT cancel — kill-switch release path) for
 *     non-browser clients that send no `Origin`. Browsers cancel via tRPC
 *     `orders.cancel` (POST). svc-matching's DELETE surface is deliberately
 *     absent from the route table entirely.
 *   · `http://localhost:8090` (the vendored shell) is not in the dev defaults. It
 *     is served same-origin through nginx and needs no CORS; listing it would
 *     grant a cross-origin capability to something that already works without one.
 */

const ALLOWED_ORIGINS_ENV = 'EDGE_ALLOWED_ORIGINS';

export const CORS_ENFORCED_ENVS = ['staging', 'prod'] as const;

/**
 * Where our own front-ends run under `pnpm dev`. Used only when nothing is
 * configured AND the environment is not enforced.
 *
 * `dev` must be frictionless: nobody should have to set an environment variable
 * to open the app they just started. Both loopback spellings are listed because
 * a browser sends whichever one is in the address bar, and `localhost` and
 * `127.0.0.1` are different origins to it even though they are the same host.
 *
 *   :3100  apps/admin  (`next dev --port 3100`) — its browser talks to its own
 *          Next routes today, but a developer poking the edge directly from that
 *          origin should not meet an invisible wall. `/admin/*` on the edge stays
 *          closed to browsers regardless; this covers `/api/*` and `/ready`.
 *
 * The product shell on :8090 is NOT here and does not need to be: nginx serves it
 * same-origin and proxies `/api` to this service by service name, so its browser
 * never makes a cross-origin request at all.
 *
 * THE :3000 PAIR IS GONE, with `apps/web` — taken in the deletion commit exactly
 * as the note that stood here required.
 *
 * Recorded because a removed control is invisible and this one was a real hole:
 * with `apps/web` deleted, `http://localhost:3000` would have been a standing
 * cross-origin grant to whatever a developer happens to start on the most
 * commonly squatted port on a workstation — a hole nobody chose, surviving only
 * because nobody remembers the port belonged to a deleted app. Do not re-add
 * either spelling for a dev convenience; set `EDGE_ALLOWED_ORIGINS` instead.
 */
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

/**
 * Parse the env format into exact origins.
 *
 * SHAPE: comma-separated absolute origins — `scheme://host[:port]`, http or
 * https, no path, no trailing slash, no credentials, no wildcard.
 *
 *   EDGE_ALLOWED_ORIGINS="https://app.example.com,https://www.example.com"
 *
 * A MALFORMED ENTRY THROWS; it is never skipped. The vendored shell's
 * `CorsAllowlist.java` skips a bare `*` silently, and that is the weaker half of
 * an otherwise sound control: skipping means an operator who wrote something is
 * served a list that differs from what they wrote, and finds out when a browser
 * they cannot see refuses a call they cannot trace. An origin is a thing that is
 * either exactly right or not an origin at all — a trailing slash is a different
 * string, `:80` is a port a browser never sends — so every problem is reported at
 * once and the process refuses to start until the list says what it means.
 *
 * That is deliberately a stricter posture than the unconfigured case (see
 * `edgeOriginAllowlist`), and the asymmetry is the point: saying nothing is a
 * closed door, saying something wrong is a boot failure.
 */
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
