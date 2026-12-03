import Fastify from 'fastify';
import { API_VERSION_HEADER } from '@intafaced/contracts/api-versions';
import { AuthError, type Principal } from '@intafaced/auth';
import { assertNoLocalTestFixtures, assertScreeningConfigured } from '@intafaced/config';
import { createAdminApi, httpLedgerOperator } from './admin-api.js';
import { readEdgeAuthority } from './live-authority.js';
import { authorityTimeoutFor } from './authority-timeout.js';
import { createHttpEdgeApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerGeoBlockGuard, registerKillSwitchGuard, registerNetworkAccessGuard } from './control-plane.js';
import { httpMatchingOperator } from './matching-operator-door.js';
import { resolveRequestRegion } from './geo-region.js';
import { CORS_ENFORCED_ENVS, edgeOriginAllowlist, registerCors } from './cors.js';
import { logScreeningAtBoot } from './screening-boot-log.js';
import { edgeEd25519Config } from './edge-ed25519-config.js';
import { env } from './env.js';
import {
  EDGE_API_KEY_RATE_BUCKET,
  rateLimitReadiness,
  rateLimitSummary,
  registerRateLimit,
  registerSecurityHeaders,
  stampKeyMeteredHeaders,
  stampRateLimitRefuseHeaders,
  type RateLimitConfig,
} from './hardening.js';
import { KillSwitchState, resolvedPathname } from './kill-switch.js';
import { adapterRead, registerAdapterStatusRoute } from './adapter-status-door.js';
import { httpMatchingApprovalRead, httpMatchingControl, httpMatchingHealthRead, registerMatchingOperatorRoutes } from './matching-proxy.js';
import { readMatchingUrl, registerMatchingVenueHaltGuard } from './matching-venue-halt.js';
import { markAuthOutcome, registerMetrics } from './metrics.js';
import { decideGateway, parseSandboxHosts, sandboxOf } from './gateway-plane.js';
import { KeyBuckets, parseRouteCosts } from './rate-bucket.js';
import { registerRateLimitsDoor } from './rate-limits-door.js';
import { API_KEY_DENIED, apiKeyRefusalBody } from './api-key-refusal.js';
import { agentHeldAction, holdAgentKeyAttempt } from './agent-key-hold.js';
import { EXPLORER_LIVE_WRITE_REFUSED, explorerLiveWrite } from './explorer-guard.js';
import { markProxied, registerReplyEnvelope, REQUEST_ID_HEADER, REQUEST_ID_OPTIONS } from './reply-envelope.js';
import { exchangePrincipal } from './principal-exchange.js';
import { keyCallReport, presentedKeyHash, replyErrorCode, reportKeyCall } from './key-call-log.js';
import { registerAccountCallLog, rememberCaller } from './account-call-log.js';
import { normalizeIp } from './request-client-ip.js';
import { upstreamBody } from './proxy-body.js';
import { forwardUpstreamResponseHeaders, prepareUpstreamRequestHeaders, refuseCookieCsrf } from './refresh-cookie-proxy.js';
import { hostedCheckoutHeaders, hostedCheckoutLocation, isHostedCheckoutPath, upstreamRedirectMode } from './hosted-checkout-proxy.js';
import { statusBadgeHeaders } from './status-badge-proxy.js';
import { historyDownloadHeaders, isBinaryHistoryReply } from './history-download-proxy.js';
import { idempotencyHeaders } from './idempotency-headers.js';
import { advisoriesFor, advisoryReplyHeaders, negotiateApiVersion, versionReplyHeaders } from './api-version.js';
import { readyUpstreamHonesty } from './ready-honesty.js';
import { edgeS2sFromEnv } from './s2s.js';
import { isS2sPath, resolve, resolveUpstreamBase, UPSTREAMS } from './routes.js';
import { withEdgeSpan } from './tracing.js';
import { userCopy } from './user-copy.js';
import { registerWidgetRampRoute } from './widget-ramp.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';

// §9 — register the TracerProvider before the first span is created.
// `@opentelemetry/api` alone is a no-op: without this call every span in
// ./tracing.ts is built, tagged and then discarded before it reaches the
// collector. Tracers grabbed at module scope resolve lazily through the proxy
// provider, so registering here still captures them.
registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

// Local-test stand-ins (ZZ / fixture-marked / only user-assigned screening list,
// INTAFACED_SCREENING_FAIL_CLOSED=off) are refused unless APP_ENV is exactly dev/test.
// The edge is where the screening list arrives (docker-compose.apps.yml). Reads the raw
// APP_ENV, not the schema default: unset = NOT dev. Throws at module scope, before the
// server listens, like `assertScreeningConfigured` below (issue #4611, pattern from #4607).
assertNoLocalTestFixtures(process.env);

/**
 * svc-edge — the front door (§9).
 *
 * Everything a browser touches arrives here, and nothing reaches a service any
 * other way. Its single job: turn a bearer token into a principal the services
 * will believe, and refuse to carry anything else the caller tried to smuggle
 * under our header prefix.
 *
 * Until this existed, `packages/contracts/src/edge.ts` verified a signature no
 * component produced, so every `scopedProcedure` in the platform refused every
 * caller. svc-identity issued a JWT that opened no door.
 */

const app = Fastify({
  logger: { level: env.LOG_LEVEL },
  disableRequestLogging: false,
  // Explicit body budget — see EDGE_BODY_LIMIT_BYTES. Refuses with 413 before
  // principal exchange or upstream work, so an oversized body is not free CPU.
  bodyLimit: env.EDGE_BODY_LIMIT_BYTES,
  // The request id is ours: a random UUID per request, never one the caller sent (`reply-envelope.ts`).
  ...REQUEST_ID_OPTIONS,
  // Unset means "believe the socket, never the header". See EDGE_TRUST_PROXY in
  // env.ts: this is what decides whether `req.ip` — and therefore the throttle's
  // key — identifies a caller or identifies our own load balancer.
  ...(env.EDGE_TRUST_PROXY === undefined ? {} : { trustProxy: env.EDGE_TRUST_PROXY }),
});

/**
 * §24 Lane A, asserted at boot rather than assumed.
 *
 * The edge is where region screening applies — it is the hosted front end, and
 * it is the component that resolves `region` server-side for every request in
 * the platform. So it is the component that must not start up unable to screen.
 *
 * Modelled on svc-protocol's §22 sovereignty assertion: throw rather than boot
 * into a state that quietly misleads users. Without a list, `checkAccess`
 * clears every region and calls it screened. In `dev` and `test` this returns
 * instead of throwing, and the warning below is the control's visibility.
 */
const screening = assertScreeningConfigured();
logScreeningAtBoot(app.log, env.APP_ENV, screening);

/**
 * Which browser origins may call this edge (see `cors.ts`).
 *
 * Read before anything is registered, because a malformed list throws here — a
 * list that does not say what its author meant is a boot failure, in the same
 * spirit as the screening list above. An ABSENT list is not: it is a closed door
 * that this log line and `/ready` make visible, and `cors.ts` argues at length
 * why the two cases differ.
 *
 * ERROR, not `warn`, when an enforced environment has nothing configured. That
 * state means every front-end this deployment serves is being refused by the
 * browser, and it presents to users as the platform being down — which is
 * exactly the failure that went unnoticed for weeks before this file had a CORS
 * layer at all.
 */
const cors = edgeOriginAllowlist();
const corsEnforced = (CORS_ENFORCED_ENVS as readonly string[]).includes(env.APP_ENV);
app.log[cors.configured ? 'info' : corsEnforced ? 'error' : 'warn'](
  { appEnv: env.APP_ENV, configured: cors.configured, allowedOrigins: cors.origins.length, source: cors.source },
  cors.summary,
);

/**
 * FIRST — before every route and before the kill-switch guard.
 *
 * The ordering is the control, not a tidiness preference. Registered here, the
 * preflight is answered without the kill-switch ever being consulted (so an
 * unauthenticated `OPTIONS` cannot report which modules an operator has halted),
 * and the allow-origin header is on the reply before any later hook or handler
 * sends a 404, a 503 or a 502 — so the browser can read our refusals instead of
 * reporting them all as the same opaque CORS error.
 */
// The one hook before CORS. It records the arrival time and, on the way out, stamps `x-request-id`,
// `x-server-received` and `x-server-sent` and completes `/api/*` error bodies. It never answers a request,
// so the ordering argument above still holds: CORS is the first hook that can send anything.
registerReplyEnvelope(app);

registerCors(app, cors);

/**
 * THEN the transport controls, in this order and after CORS for the reasons
 * `hardening.ts` sets out: a preflight is answered before the limiter can spend
 * a user's budget on it, and the allow-origin header is already on the reply
 * when a 429 is sent, so a browser can read the refusal instead of reporting it
 * as an opaque CORS failure.
 */
await registerSecurityHeaders(app);

const rateLimit: RateLimitConfig = {
  enabled: env.EDGE_RATE_LIMIT_ENABLED,
  max: env.EDGE_RATE_LIMIT_MAX,
  windowMs: env.EDGE_RATE_LIMIT_WINDOW_MS,
  trustProxy: env.EDGE_TRUST_PROXY !== undefined,
};
await registerRateLimit(app, rateLimit);

// Same posture as the screening and CORS lines above: say what the control
// actually resolved to, because "throttle installed" and "throttle keyed on
// something meaningful" are different facts and only one of them is protection.
const rateLimitState = rateLimitSummary(rateLimit);
app.log[rateLimitState.level]({ appEnv: env.APP_ENV, ...rateLimit }, rateLimitState.summary);

const envLookup = (name: string): string | undefined => process.env[name];

/** Every API key's token bucket on this replica (`rate-bucket.ts`). The address throttle stays in hardening.ts. */
const keyBuckets = new KeyBuckets();
/** The owner's per-route cost table. Empty while unset: every key call is then refused `edge.cost_unset`. */
const routeCosts = parseRouteCosts(env.EDGE_RATE_ROUTE_COSTS);
/** Hosts that address the sandbox environment (`EDGE_SANDBOX_HOSTS`). Empty: every sandbox key refuses `env.mismatch`. */
const sandboxHosts = parseSandboxHosts(env.EDGE_SANDBOX_HOSTS);

const edgeEd25519 = edgeEd25519Config(env);
if (!edgeEd25519 && !env.EDGE_PRINCIPAL_SECRET) {
  throw new Error('svc-edge: set EDGE_PRINCIPAL_PRIVATE_KEY with EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS (or legacy EDGE_PRINCIPAL_SECRET).');
}

// The edge's own service key (S2S v3). Unset S2S_AUTH_MODE leaves every call exactly as it was.
const edgeS2s = edgeS2sFromEnv(env);

const tokenConfig = {
  secret: env.JWT_ACCESS_SECRET,
  issuer: env.JWT_ISSUER,
  audience: env.JWT_AUDIENCE,
  accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
};

/** §14.6 — the operator kill-switch, and the first one in the platform anything can reach. */
const killSwitches = new KillSwitchState({ statePath: env.EDGE_KILL_STATE_PATH });

/** Under VITEST an unset window is 0 so a shared fixture session cannot leak between cases. */
const authorityPositiveCacheMs = process.env.VITEST ? 0 : env.EDGE_AUTHORITY_POSITIVE_CACHE_MS;

const sessionLive = async (principal: Principal) => {
  if (
    principal.kid ||
    principal.sub_account ||
    (
      await readEdgeAuthority(principal, {
        identityUrl: env.IDENTITY_URL,
        identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
        s2s: edgeS2s,
        timeoutMs: env.EDGE_AUTHORITY_STRICT_TIMEOUT_MS,
        positiveCacheMs: 0,
      })
    ).status !== 'eligible'
  )
    throw new AuthError('Operator session is not live', 'token.invalid');
};

const admin = createAdminApi(killSwitches, {
  tokens: tokenConfig,
  sessionLive,
  // Null when unset, and the console is told. `LEDGER_URL` is a URL, not a
  // secret — `env.ts` withholds `DATABASE_URL`, `NATS_URL` and
  // `INTERNAL_SERVICE_SECRET` from this service, and none of them is needed
  // here: the edge forwards the operator's own token and holds no credential of
  // the ledger's.
  ledger: env.LEDGER_URL ? httpLedgerOperator(env.LEDGER_URL, env.UPSTREAM_TIMEOUT_MS) : null,
  complianceQueuePath: env.EDGE_COMPLIANCE_QUEUE_PATH,
  reconcileLastPath: env.EDGE_RECONCILE_LAST_PATH,
  approvals: createHttpEdgeApprovalConsumer({
    identityUrl: env.IDENTITY_URL,
    edgeSecret: env.EDGE_PRINCIPAL_SECRET,
    region: env.DEFAULT_REGION,
    ed25519: edgeEd25519,
  }),
});

/**
 * §14.5 — the scrape surface, and the numbers the SLO panel is drawn from.
 *
 * Registered HERE, before the kill-switch guard and the proxy, for a reason that
 * is entirely about what ends up in the denominator. The `onResponse` hook it
 * installs counts every reply this process sends — a 429 from the limiter above,
 * a 503 from the guard below, a 400 from the path resolver, a 502 from a dead
 * upstream. An availability SLO that only sees requests which reached a handler
 * is an SLO that reports green through an outage.
 *
 * `tooling/infra/prometheus.yaml` scrapes this at `svc-edge:4000/metrics`, and
 * `observability-wiring.test.ts` asserts that host, port and path against the
 * real config and the real compose file rather than trusting this comment.
 */
registerMetrics(app, { service: env.SERVICE_NAME });

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));

app.get('/ready', async () => ({
  ready: true,
  // The route table, so an operator can see what the edge will forward without
  // reading the source. Deliberately no secrets, no upstream URLs.
  //
  // Env var set is `configured`, not a live hop. This process does not fetch
  // upstream `/health`. A prefix in `absent` would have been forwarded to
  // localhost in staging/prod (a 200/502 on an unset door).
  routes: UPSTREAMS.map((u) => u.prefix),
  upstreamConfiguration: readyUpstreamHonesty(envLookup),
  // Whether screening is armed, and how many regions it refuses — a count, not
  // the codes. An operator needs to see the control is on; an unauthenticated
  // caller does not need our exact configuration read back to them.
  //
  // `declaration` is here because `configured` stopped being enough to identify
  // the state. There are now two ways to be configured: a supplied list
  // (`listed`), and a recorded "reviewed, and no region is screened out"
  // (`reviewed-empty`), and the second is `configured: true` with
  // `blockedRegions: 0`. A probe with only the boolean and the count would render
  // that identically to a short list, and the one thing this whole control exists
  // to prevent is two different compliance states looking like the same number.
  // It is a state name, not configuration content — it says which question was
  // answered, never which regions.
  screening: {
    configured: screening.configured,
    declaration: screening.declaration,
    blockedRegions: screening.blockedRegions.length,
  },
  // Same shape, same reason: whether a browser allowlist was SUPPLIED, and how
  // many origins it holds — a count, never the origins themselves. "Zero because
  // nobody configured one" and "zero because the list is short" are different
  // facts, and a probe that renders both as `0` cannot tell an operator which
  // one is why the front-end says the platform is unreachable.
  cors: { configured: cors.configured, allowedOrigins: cors.origins.length },
  // Throttle posture without boot logs. multiReplicaShared is always false —
  // counters are per process; do not invent a shared store on /ready.
  rateLimit: rateLimitReadiness(rateLimit),
  // Body budget the process will accept (bytes). Count only — not a secret.
  bodyLimitBytes: env.EDGE_BODY_LIMIT_BYTES,
  // Readiness is about the process, never about the switches: a killed module is
  // an operator's decision, and taking the edge out of the load balancer because
  // of it would remove the surface that serves cancels and reads.
  //
  // `disabledModules` is deliberately ABSENT here. `/ready` is unauthenticated
  // and a CORS surface; publishing the halt list let any caller learn which
  // modules an operator had killed — the same oracle the preflight ordering
  // exists to deny (audit 2026-08-08 #5). Operators read the list from
  // `GET /admin/status` (admin:write + MFA).
}));

// ── Operator control plane (§14.6) ─────────────────────────────────
//
// Both live in `control-plane.ts` rather than inline here, so the end-to-end
// test drives THE SAME code this process serves. A kill-switch verified only
// through a test-only copy of the rule is not verified.

registerKillSwitchGuard(app, killSwitches);
// Matching venue halt-all on NEW trade writes. Unset MATCHING_URL skips.
// Never invent an operator or POST /halt-all.
registerMatchingVenueHaltGuard(app, { matchingUrl: env.MATCHING_URL });
// Geo-block on /api — unset/empty screening is unknown, not a geo-clearance.
// Must not invent sanctions list content (Class X).
registerGeoBlockGuard(app);
// Network fail-closed on /api — product Done bar for VPN/signal residual.
// Must not invent a partner; refuses only when env arms fail-closed / flagged.
registerNetworkAccessGuard(app);
registerAdminRoutes(
  app,
  admin,
  env.MATCHING_URL && (edgeEd25519 || env.EDGE_PRINCIPAL_SECRET)
    ? httpMatchingOperator(env.MATCHING_URL, env.UPSTREAM_TIMEOUT_MS, env.EDGE_PRINCIPAL_SECRET, edgeEd25519)
    : null,
);

const matchingUrl = readMatchingUrl(env.MATCHING_URL);
const matchingSecret = env.MATCHING_EDGE_SIGNING_SECRET;
registerMatchingOperatorRoutes(app, {
  tokens: tokenConfig,
  authenticateWrite: (header) => admin.authenticate(header),
  sessionLive,
  matching:
    matchingUrl && matchingSecret ? httpMatchingControl(matchingUrl, matchingSecret, env.UPSTREAM_TIMEOUT_MS, undefined, edgeS2s) : null,
  blocked: !matchingUrl
    ? { code: 'matching_unconfigured', key: 'MATCHING_URL' }
    : !matchingSecret
      ? { code: 'matching_credential_unconfigured', key: 'MATCHING_EDGE_SIGNING_SECRET' }
      : null,
  // The engine's health is public on its network: reading it needs MATCHING_URL only, never the signing secret.
  healthRead: matchingUrl ? httpMatchingHealthRead(matchingUrl, env.UPSTREAM_TIMEOUT_MS) : null,
  readApproval: httpMatchingApprovalRead(env.IDENTITY_URL, env.UPSTREAM_TIMEOUT_MS),
});

// The published cost table and a key's usage for its owner (J-developer-06 #1 #3).
registerRateLimitsDoor(app, {
  tokens: tokenConfig,
  sessionLive,
  buckets: keyBuckets,
  costs: routeCosts,
  edgeLimit: rateLimit.enabled ? { max: rateLimit.max, windowMs: rateLimit.windowMs } : null,
});

// The FIX and SBE adapters' own status (J-cex-spot-20 #3), each signed with its own read key.
registerAdapterStatusRoute(app, {
  tokens: tokenConfig,
  sessionLive,
  fix: adapterRead(
    env.FIX_STATUS_URL,
    env.FIX_STATUS_READ_SECRET,
    {
      service: 'svc-fix',
      code: 'fix_status_unconfigured',
      urlKey: 'FIX_STATUS_URL',
      secretKey: 'FIX_STATUS_READ_SECRET',
    },
    env.UPSTREAM_TIMEOUT_MS,
    edgeS2s,
  ),
  sbe: adapterRead(
    env.WS_STATUS_URL,
    env.WS_STATUS_READ_SECRET,
    {
      service: 'svc-ws',
      code: 'ws_status_unconfigured',
      urlKey: 'WS_STATUS_URL',
      secretKey: 'WS_STATUS_READ_SECRET',
    },
    env.UPSTREAM_TIMEOUT_MS,
    edgeS2s,
  ),
});

registerWidgetRampRoute(app);

/**
 * The proxy.
 *
 * A catch-all rather than a route per upstream, because the failure mode of a
 * missing route must be 404 — not "fell through to a default upstream".
 *
 * Encapsulated so the JSON parser here can keep RAW BYTES (pay webhook HMAC)
 * without turning `/admin/*` bodies into Buffers. Fastify parsers are
 * per-context; the parent keeps the object parser the control plane needs.
 */
await app.register(async (api) => {
  api.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  api.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  // A key's call log (J-developer-08): every reply to an API key's call is reported to identity once its status is
  // final, with the typed error code an error reply names. A failed report is logged; the reply goes out as it would
  // have (`key-call-log.ts`).
  api.addHook('onSend', async (req, reply, payload) => {
    const keyHash = presentedKeyHash(req.headers.authorization);
    if (!keyHash || !env.IDENTITY_OWNERSHIP_SECRET) return payload;
    const recorded = await reportKeyCall({
      identityUrl: env.IDENTITY_URL,
      identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
      s2s: edgeS2s,
      report: keyCallReport({
        keyHash,
        requestId: String(req.id),
        method: req.method,
        url: req.url,
        status: reply.statusCode,
        errorCode: replyErrorCode(reply.statusCode, payload),
        clientIp: normalizeIp(req.ip),
        at: new Date(),
      }),
    });
    if (!recorded) req.log.warn({ path: req.url.split('?')[0] }, 'edge: key call not recorded');
    return payload;
  });

  // An account's call line: each reply to a signed-in person's call is logged by account id (`account-call-log.ts`).
  registerAccountCallLog(api);

  api.all('/api/*', async (req, reply) => {
    // The same resolver the onRequest guards read, so the proxy forwards exactly the path they judged. Null (a path
    // not in normal form, or one with no single answer) was already refused there; refused here too as a belt.
    const pathname = resolvedPathname(req.url);
    if (pathname === null) {
      return reply.code(400).send({ error: userCopy('edge.unresolvable_path'), code: 'edge.unresolvable_path' });
    }
    const url = new URL(req.url, `http://${env.HTTP_HOST}`);
    const target = resolve(pathname);

    if (!target) {
      // An unlisted prefix is not forwarded anywhere. An edge that proxies what
      // it does not recognise is a proxy for the entire internal network.
      return reply.code(404).send({ error: userCopy('edge.no_route'), code: 'edge.no_route' });
    }

    if (isS2sPath(target.path, target.upstream.module)) {
      // Belt: the onRequest hook already refuses this. Kept so a future route
      // that skips the hook cannot open the service plane.
      return reply.code(404).send({ error: userCopy('edge.s2s_not_proxied'), code: 'edge.s2s_not_proxied' });
    }

    const resolved = resolveUpstreamBase(target.upstream, envLookup, env.APP_ENV);
    if ('unwired' in resolved) {
      // Staging/prod with no PAY_URL (etc.) used to silently hit localhost.
      // 503 + named code, not a 200/502 that looks like the service is down.
      req.log.error({ prefix: target.upstream.prefix, envVar: target.upstream.envVar }, 'edge: upstream env unset');
      return reply.code(503).send({
        error: userCopy('edge.upstream_unwired'),
        code: 'edge.upstream_unwired',
        module: target.upstream.module,
      });
    }

    // The kill-switch already ran, in the `onRequest` hook registered above —
    // before body parsing and before this handler exists. See `control-plane.ts`
    // for why it is a hook and not a check here: a guard inside one handler
    // protects that handler, a hook protects the door.

    // Region: DEFAULT_REGION, or trusted geo header when EDGE_GEO_COUNTRY_HEADER
    // + EDGE_TRUST_PROXY are both set. Never caller-supplied free-form region.
    const regionRes = resolveRequestRegion({
      defaultRegion: env.DEFAULT_REGION,
      trustProxy: env.EDGE_TRUST_PROXY !== undefined,
      geoHeaderName: env.EDGE_GEO_COUNTRY_HEADER,
      headers: req.headers as Record<string, string | string[] | undefined>,
    });
    if (regionRes.refuseCode) {
      return reply.code(403).send({
        error: regionRes.note,
        code: regionRes.refuseCode,
      });
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body)
        : req.body instanceof Uint8Array
          ? Buffer.from(req.body)
          : Buffer.alloc(0);
    const exchanged = await exchangePrincipal(req.headers, {
      tokens: tokenConfig,
      edgeSecret: env.EDGE_PRINCIPAL_SECRET,
      ed25519: edgeEd25519,
      region: regionRes.region,
      // Direct to identity for `ifc_…` API keys — never via this edge (loop).
      identityUrl: env.IDENTITY_URL,
      // Dedicated current identity read. Missing key refuses authenticated forwarding.
      identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
      s2s: edgeS2s,
      // Server-resolved hop (trust-proxy / socket). Never a client-supplied
      // x-forwarded-for — principal-exchange strips those and writes this.
      clientIp: req.ip,
      resolvedProduct: target.upstream.module,
      authorityTimeoutMs: authorityTimeoutFor(req.method, target.upstream.module, env),
      authorityPositiveCacheMs,
      request: { method: req.method, path: `${url.pathname}${url.search}`, body: rawBody },
    });

    // Identity could not be asked (slow, down, malformed answer). That is not "signed out": refuse
    // this request with a retryable 503 and never forward it as anonymous, so the client keeps its
    // session and retries. Money and security writes stop here too, with nothing executed.
    if (exchanged.rejected === 'unavailable') {
      req.log.warn({ path: url.pathname }, 'edge: identity authority unavailable');
      markAuthOutcome(req, 'refused');
      return reply
        .code(503)
        .header('retry-after', '1')
        .send({ error: userCopy('edge.authority_unavailable'), code: 'edge.authority_unavailable' });
    }

    // A presented API key that could not be opened is refused here and forwarded nowhere. A key has no
    // refresh path, so anonymous forwarding only told the bot "authentication required", the same words as
    // sending no key (`api-key-refusal.ts`).
    if (exchanged.apiKeyRefusal) {
      // A 503 refusal (the owner's signing window is blank) is a platform setup gap, not a bad key: warn.
      const level = exchanged.apiKeyRefusal.status >= 500 ? 'warn' : 'info';
      req.log[level]({ code: exchanged.apiKeyRefusal.code, path: url.pathname }, 'edge: api key refused');
      markAuthOutcome(req, 'refused');
      return reply.code(exchanged.apiKeyRefusal.status).send(apiKeyRefusalBody(exchanged.apiKeyRefusal));
    }

    // A refused token is logged and the request continues as ANONYMOUS. The
    // service decides — `protectedProcedure` answers UNAUTHORIZED with the right
    // status, and a `publicProcedure` still works, which is what lets a caller
    // with an expired token reach `auth.refresh` and recover.
    if (exchanged.rejected) {
      req.log.info({ reason: exchanged.rejected, path: url.pathname }, 'edge: token refused, forwarding anonymous');
    }

    // Recorded for the metric, not for the response. Kept as three values rather
    // than a boolean because "presented nothing" and "presented something we
    // refused" are different incidents: a spike in `refused` after a deploy is a
    // signing-key mismatch, and a spike in `anonymous` is a front-end that stopped
    // attaching the header. An availability panel that merges them shows neither.
    markAuthOutcome(req, exchanged.rejected ? 'refused' : exchanged.principal ? 'authenticated' : 'anonymous');
    rememberCaller(req, exchanged.principal);

    // The API explorer never writes with a live key (DV-console-01): its tagged write is refused before anything else.
    if (explorerLiveWrite(req.method, req.headers, exchanged.principal)) {
      req.log.info({ path: url.pathname }, 'edge: explorer write with a live key refused');
      return reply.code(403).send({ error: userCopy(EXPLORER_LIVE_WRITE_REFUSED), code: EXPLORER_LIVE_WRITE_REFUSED });
    }

    // An agent key cannot move money (J-developer-15 #6): its payout or refund is refused `auth.scope_denied` and never
    // forwarded, and nothing is written. Any other key's request goes on below.
    const heldAction = exchanged.principal?.kid ? agentHeldAction(req.method, url.pathname) : undefined;
    if (heldAction && exchanged.principal?.kid) {
      const hold = env.IDENTITY_OWNERSHIP_SECRET
        ? await holdAgentKeyAttempt({
            identityUrl: env.IDENTITY_URL,
            identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
            s2s: edgeS2s,
            userId: exchanged.principal.userId,
            keyId: exchanged.principal.kid,
            action: heldAction,
            method: req.method,
            path: url.pathname,
            body: rawBody,
          })
        : ({ kind: 'unavailable' } as const);
      if (hold.kind === 'unavailable') {
        req.log.warn({ path: url.pathname }, 'edge: agent hold could not be recorded');
        return reply
          .code(503)
          .header('retry-after', '1')
          .send({ error: userCopy('edge.authority_unavailable'), code: 'edge.authority_unavailable' });
      }
      if (hold.kind === 'refused') {
        return reply.code(API_KEY_DENIED.status).send(apiKeyRefusalBody(API_KEY_DENIED));
      }
      if (hold.kind === 'agent_refused') {
        req.log.info({ action: heldAction, code: hold.code }, 'edge: agent key money action refused');
        return reply.code(403).send({ error: userCopy(hold.code), code: hold.code });
      }
    }

    // One key/scope/quota/sandbox plane. Dialects stay two — refuse bodies are
    // CCXT on /api/v1 and tRPC on /api/pay. The environment rule (env.mismatch)
    // runs first for every principal; interactive sessions skip scope and quota.
    const gate = decideGateway({
      pathname: url.pathname,
      method: req.method,
      principal: exchanged.principal,
      buckets: keyBuckets,
      keyRateLimit: exchanged.keyRateLimit,
      costs: routeCosts,
      now: Date.now(),
      host: req.headers.host,
      sandboxHosts,
    });
    if (exchanged.principal?.kid) {
      reply.header('x-intafaced-key-env', sandboxOf(exchanged.principal) ? 'sandbox' : 'live');
    }
    if (!gate.allow) {
      if (gate.status === 429 && gate.limited) {
        stampRateLimitRefuseHeaders(reply, {
          limit: gate.limited.limit,
          resetSeconds: gate.limited.retryAfterSeconds,
          bucket: EDGE_API_KEY_RATE_BUCKET,
          cost: gate.limited.cost,
          reason: gate.limited.reason,
        });
      }
      return reply.code(gate.status).send(gate.body);
    }
    if (gate.metered) stampKeyMeteredHeaders(reply, { ...gate.metered, bucket: EDGE_API_KEY_RATE_BUCKET });

    const csrf = refuseCookieCsrf({
      method: req.method,
      pathname: url.pathname,
      headers: req.headers,
      allowedOrigins: cors.origins,
    });
    if (csrf) {
      return reply.code(403).send({ error: userCopy(csrf.code), code: csrf.code });
    }

    // The dated API version on /api/v1 (`api-version.ts`): an unknown value, or a key call with neither a header nor an
    // account default, is refused here and forwarded nowhere.
    const version = negotiateApiVersion({
      pathname: url.pathname,
      header: req.headers[API_VERSION_HEADER],
      apiKey: Boolean(exchanged.principal?.kid),
      accountDefault: exchanged.apiVersionDefault ?? null,
    });
    if (version.kind === 'refuse') {
      return reply.code(version.status).send({ error: version.message, message: version.message, code: version.code });
    }
    // The service is told the version that applies (the account default too), so it can answer that version's behaviour.
    if (version.kind === 'apply') exchanged.headers[API_VERSION_HEADER] = version.version;
    for (const [name, value] of Object.entries({
      ...versionReplyHeaders(version),
      ...advisoryReplyHeaders(advisoriesFor({ method: req.method, pathname: url.pathname, body: rawBody })),
    })) {
      reply.header(name, value);
    }

    const body = upstreamBody(req.method, req.body);
    const upstreamUrl = `${resolved.base}${target.path}${url.search}`;
    // The forward carries no service signature: only the user principal the edge signed.
    // The edge's request id replaces any the caller sent, so a service log line and the reply name the same call.
    const upstreamHeaders = { ...prepareUpstreamRequestHeaders(url.pathname, exchanged.headers), [REQUEST_ID_HEADER]: String(req.id) };

    return withEdgeSpan(
      'edge.proxy',
      {
        upstream: target.upstream.prefix,
        method: req.method,
        auth: exchanged.rejected ?? (exchanged.principal ? 'authenticated' : 'anonymous'),
      },
      async () => {
        let response: Response;
        try {
          const request = {
            method: req.method,
            headers: upstreamHeaders,
            // A redirect is an upstream failure, except the hosted checkout's 303 to its session page.
            redirect: upstreamRedirectMode(url.pathname),
            cache: 'no-store',
            ...(body === undefined ? {} : { body }),
            signal: AbortSignal.timeout(env.UPSTREAM_TIMEOUT_MS),
          };
          response = await fetch(upstreamUrl, request);
        } catch (err) {
          // 502, not 500: the edge is fine, the upstream is not, and a caller
          // needs to tell those apart before deciding whether to retry.
          req.log.error({ err, upstream: target.upstream.prefix }, 'edge: upstream unreachable');
          return reply.code(502).send({ error: userCopy('edge.upstream_unavailable'), code: 'edge.upstream_unavailable' });
        }

        const binaryHistory = isBinaryHistoryReply(url.pathname, response.headers.get('content-type'));
        // Kept as `text` for reply-envelope.test.ts's source pin (string for JSON/text, Buffer for binary history gzip).
        const text = binaryHistory ? Buffer.from(await response.arrayBuffer()) : await response.text();
        const forwarded: Record<string, string | string[]> = {
          ...forwardUpstreamResponseHeaders(url.pathname, response.headers),
          ...hostedCheckoutHeaders(url.pathname, response.headers),
          ...statusBadgeHeaders(url.pathname, response.headers),
          ...historyDownloadHeaders(url.pathname, response.headers),
          ...idempotencyHeaders(url.pathname, response.headers),
        };
        // Only checkout paths fetch with `redirect: 'manual'`; anywhere else a 3xx that reached here passes as before.
        if (isHostedCheckoutPath(url.pathname) && response.status >= 300 && response.status < 400) {
          const location = hostedCheckoutLocation(response.status, response.headers);
          if (!location) {
            req.log.error({ upstream: target.upstream.prefix, status: response.status }, 'edge: upstream redirect refused');
            return reply.code(502).send({ error: userCopy('edge.upstream_unavailable'), code: 'edge.upstream_unavailable' });
          }
          forwarded.location = location;
        }
        let sent = reply.code(response.status);
        for (const [name, value] of Object.entries(forwarded)) {
          sent = sent.header(name, value);
        }
        // Only now is the body the service's: the envelope adds `requestId` to an error and changes nothing else.
        // Every refusal above this line is the edge's own and gets the full edge body.
        markProxied(req);
        return sent.send(text);
      },
    );
  });
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT, routes: UPSTREAMS.length }, 'svc-edge ready');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      await app.close();
      process.exit(0);
    })();
  });
}
