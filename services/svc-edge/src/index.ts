import Fastify from 'fastify';
import { API_VERSION_HEADER } from '@intafaced/contracts/api-versions';
import { AuthError, type Principal } from '@intafaced/auth';
import { EdgePostureError, assertNoLocalTestFixtures, assertScreeningConfigured, isProductionPosture } from '@intafaced/config';
import { createAdminApi, httpLedgerOperator } from './admin-api.js';
import { readEdgeAuthority } from './live-authority.js';
import { authorityTimeoutFor } from './authority-timeout.js';
import { createHttpEdgeApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerGeoBlockGuard, registerKillSwitchGuard, registerNetworkAccessGuard } from './control-plane.js';
import { httpMatchingOperator } from './matching-operator-door.js';
import { resolveRequestRegion } from './geo-region.js';
import { parseEdgeTrustProxy } from './trust-proxy.js';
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

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

assertNoLocalTestFixtures(process.env);

const trustProxy = parseEdgeTrustProxy(env.EDGE_TRUST_PROXY);

const app = Fastify({
  logger: { level: env.LOG_LEVEL },
  disableRequestLogging: false,
  bodyLimit: env.EDGE_BODY_LIMIT_BYTES,
  ...REQUEST_ID_OPTIONS,
  ...(trustProxy.enabled ? { trustProxy: trustProxy.fastifyTrustProxy } : {}),
});

const screening = assertScreeningConfigured();
logScreeningAtBoot(app.log, env.APP_ENV, screening);

const cors = edgeOriginAllowlist();
const corsEnforced = (CORS_ENFORCED_ENVS as readonly string[]).includes(env.APP_ENV);
app.log[cors.configured ? 'info' : corsEnforced ? 'error' : 'warn'](
  { appEnv: env.APP_ENV, configured: cors.configured, allowedOrigins: cors.origins.length, source: cors.source },
  cors.summary,
);

registerReplyEnvelope(app);

registerCors(app, cors);

await registerSecurityHeaders(app);

const rateLimit: RateLimitConfig = {
  enabled: env.EDGE_RATE_LIMIT_ENABLED,
  max: env.EDGE_RATE_LIMIT_MAX,
  windowMs: env.EDGE_RATE_LIMIT_WINDOW_MS,
  trustProxy: trustProxy.enabled,
};
await registerRateLimit(app, rateLimit);

const rateLimitState = rateLimitSummary(rateLimit);
app.log[rateLimitState.level]({ appEnv: env.APP_ENV, ...rateLimit }, rateLimitState.summary);

const envLookup = (name: string): string | undefined => process.env[name];

const keyBuckets = new KeyBuckets();
const routeCosts = parseRouteCosts(env.EDGE_RATE_ROUTE_COSTS);
const sandboxHosts = parseSandboxHosts(env.EDGE_SANDBOX_HOSTS);

const edgeEd25519 = edgeEd25519Config(env);
if (!edgeEd25519 && isProductionPosture(process.env)) {
  throw new EdgePostureError(env.APP_ENV ?? null);
}
if (!edgeEd25519 && !env.EDGE_PRINCIPAL_SECRET) {
  throw new Error('svc-edge: set EDGE_PRINCIPAL_PRIVATE_KEY with EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS (or legacy EDGE_PRINCIPAL_SECRET).');
}

const edgeS2s = edgeS2sFromEnv(env);

const tokenConfig = {
  secret: env.JWT_ACCESS_SECRET,
  issuer: env.JWT_ISSUER,
  audience: env.JWT_AUDIENCE,
  accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
};

const killSwitches = new KillSwitchState({ statePath: env.EDGE_KILL_STATE_PATH });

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

registerMetrics(app, { service: env.SERVICE_NAME });

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));

app.get('/ready', async () => ({
  ready: true,
  routes: UPSTREAMS.map((u) => u.prefix),
  upstreamConfiguration: readyUpstreamHonesty(envLookup),
  screening: {
    configured: screening.configured,
    declaration: screening.declaration,
    blockedRegions: screening.blockedRegions.length,
  },
  cors: { configured: cors.configured, allowedOrigins: cors.origins.length },
  rateLimit: rateLimitReadiness(rateLimit),
  bodyLimitBytes: env.EDGE_BODY_LIMIT_BYTES,
}));

registerKillSwitchGuard(app, killSwitches);
registerMatchingVenueHaltGuard(app, { matchingUrl: env.MATCHING_URL });
registerGeoBlockGuard(app);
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
  healthRead: matchingUrl ? httpMatchingHealthRead(matchingUrl, env.UPSTREAM_TIMEOUT_MS) : null,
  readApproval: httpMatchingApprovalRead(env.IDENTITY_URL, env.UPSTREAM_TIMEOUT_MS),
});

registerRateLimitsDoor(app, {
  tokens: tokenConfig,
  sessionLive,
  buckets: keyBuckets,
  costs: routeCosts,
  edgeLimit: rateLimit.enabled ? { max: rateLimit.max, windowMs: rateLimit.windowMs } : null,
});

registerAdapterStatusRoute(app, {
  tokens: tokenConfig,
  sessionLive,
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

await app.register(async (api) => {
  api.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  api.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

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

  registerAccountCallLog(api);

  api.all('/api/*', async (req, reply) => {
    const pathname = resolvedPathname(req.url);
    if (pathname === null) {
      return reply.code(400).send({ error: userCopy('edge.unresolvable_path'), code: 'edge.unresolvable_path' });
    }
    const url = new URL(req.url, `http://${env.HTTP_HOST}`);
    const target = resolve(pathname);

    if (!target) {
      return reply.code(404).send({ error: userCopy('edge.no_route'), code: 'edge.no_route' });
    }

    if (isS2sPath(target.path, target.upstream.module)) {
      return reply.code(404).send({ error: userCopy('edge.s2s_not_proxied'), code: 'edge.s2s_not_proxied' });
    }

    const resolved = resolveUpstreamBase(target.upstream, envLookup, env.APP_ENV);
    if ('unwired' in resolved) {
      req.log.error({ prefix: target.upstream.prefix, envVar: target.upstream.envVar }, 'edge: upstream env unset');
      return reply.code(503).send({
        error: userCopy('edge.upstream_unwired'),
        code: 'edge.upstream_unwired',
        module: target.upstream.module,
      });
    }

    const regionRes = resolveRequestRegion({
      defaultRegion: env.DEFAULT_REGION,
      trustProxy: trustProxy.isTrustedPeer(req.socket.remoteAddress),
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
      identityUrl: env.IDENTITY_URL,
      identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
      s2s: edgeS2s,
      clientIp: req.ip,
      resolvedProduct: target.upstream.module,
      authorityTimeoutMs: authorityTimeoutFor(req.method, target.upstream.module, env),
      authorityPositiveCacheMs,
      request: { method: req.method, path: `${url.pathname}${url.search}`, body: rawBody },
    });

    if (exchanged.rejected === 'unavailable') {
      req.log.warn({ path: url.pathname }, 'edge: identity authority unavailable');
      markAuthOutcome(req, 'refused');
      return reply
        .code(503)
        .header('retry-after', '1')
        .send({ error: userCopy('edge.authority_unavailable'), code: 'edge.authority_unavailable' });
    }

    if (exchanged.apiKeyRefusal) {
      const level = exchanged.apiKeyRefusal.status >= 500 ? 'warn' : 'info';
      req.log[level]({ code: exchanged.apiKeyRefusal.code, path: url.pathname }, 'edge: api key refused');
      markAuthOutcome(req, 'refused');
      return reply.code(exchanged.apiKeyRefusal.status).send(apiKeyRefusalBody(exchanged.apiKeyRefusal));
    }

    if (exchanged.rejected) {
      req.log.info({ reason: exchanged.rejected, path: url.pathname }, 'edge: token refused, forwarding anonymous');
    }

    markAuthOutcome(req, exchanged.rejected ? 'refused' : exchanged.principal ? 'authenticated' : 'anonymous');
    rememberCaller(req, exchanged.principal);

    if (explorerLiveWrite(req.method, req.headers, exchanged.principal)) {
      req.log.info({ path: url.pathname }, 'edge: explorer write with a live key refused');
      return reply.code(403).send({ error: userCopy(EXPLORER_LIVE_WRITE_REFUSED), code: EXPLORER_LIVE_WRITE_REFUSED });
    }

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

    const version = negotiateApiVersion({
      pathname: url.pathname,
      header: req.headers[API_VERSION_HEADER],
      apiKey: Boolean(exchanged.principal?.kid),
      accountDefault: exchanged.apiVersionDefault ?? null,
    });
    if (version.kind === 'refuse') {
      return reply.code(version.status).send({ error: version.message, message: version.message, code: version.code });
    }
    if (version.kind === 'apply') exchanged.headers[API_VERSION_HEADER] = version.version;
    for (const [name, value] of Object.entries({
      ...versionReplyHeaders(version),
      ...advisoryReplyHeaders(advisoriesFor({ method: req.method, pathname: url.pathname, body: rawBody })),
    })) {
      reply.header(name, value);
    }

    const body = upstreamBody(req.method, req.body);
    const upstreamUrl = `${resolved.base}${target.path}${url.search}`;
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
            redirect: upstreamRedirectMode(url.pathname),
            cache: 'no-store',
            ...(body === undefined ? {} : { body }),
            signal: AbortSignal.timeout(env.UPSTREAM_TIMEOUT_MS),
          };
          response = await fetch(upstreamUrl, request);
        } catch (err) {
          req.log.error({ err, upstream: target.upstream.prefix }, 'edge: upstream unreachable');
          return reply.code(502).send({ error: userCopy('edge.upstream_unavailable'), code: 'edge.upstream_unavailable' });
        }

        const binaryHistory = isBinaryHistoryReply(url.pathname, response.headers.get('content-type'));
        const text = binaryHistory ? Buffer.from(await response.arrayBuffer()) : await response.text();
        const forwarded: Record<string, string | string[]> = {
          ...forwardUpstreamResponseHeaders(url.pathname, response.headers),
          ...hostedCheckoutHeaders(url.pathname, response.headers),
          ...statusBadgeHeaders(url.pathname, response.headers),
          ...historyDownloadHeaders(url.pathname, response.headers),
          ...idempotencyHeaders(url.pathname, response.headers),
        };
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
