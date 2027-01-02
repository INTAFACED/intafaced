import { endsPlainly, logged, messageOf } from '@intafaced/feature-kit';
import { cardArt } from './card-art.js';
import Fastify from 'fastify';
import { API_VERSION_HEADER } from '@intafaced/contracts/api-versions';
import { neverSent, ShortAway } from '@intafaced/contracts/short-away';
import { EdgePostureError, assertNoLocalTestFixtures, assertScreeningConfigured, isProductionPosture } from '@intafaced/config';
import { createAdminApi, httpLedgerOperator } from './admin-api.js';
import { sendAuthorityUnavailable, sessionLiveCheck } from './session-live.js';
import { authorityTimeoutFor } from './authority-timeout.js';
import { createHttpEdgeApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerGeoBlockGuard, registerKillSwitchGuard, registerNetworkAccessGuard } from './control-plane.js';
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
import { EXITS_ONLY_HEADER, KillSwitchState, resolvedPathname } from './kill-switch.js';
import { TradeStopTeller } from './trade-stop.js';
import { markAuthOutcome, registerMetrics } from './metrics.js';
import { decideGateway, parseSandboxHosts, sandboxOf } from './gateway-plane.js';
import { RegionRefusals } from './region-refusals.js';
import { KeyBuckets, parseRouteCosts } from './rate-bucket.js';
import { PlatformWatch, registerPlatformStatus } from './platform-status.js';
import { registerRateLimitsDoor } from './rate-limits-door.js';
import { pageRooms, refusesItself, registerRoomsDoor } from './rooms-door.js';
import { API_KEY_DENIED, apiKeyRefusalBody } from './api-key-refusal.js';
import { agentHeldAction, holdAgentKeyAttempt } from './agent-key-hold.js';
import { EXPLORER_LIVE_WRITE_REFUSED, explorerLiveWrite } from './explorer-guard.js';
import { markProxied, registerReplyEnvelope, REQUEST_ID_HEADER, REQUEST_ID_OPTIONS } from './reply-envelope.js';
import { exchangePrincipal } from './principal-exchange.js';
import { registerKeyCallLog } from './key-call-log.js';
import { registerAccountCallLog, rememberCaller } from './account-call-log.js';
import { EDGE_LOG_SERIALIZERS, EdgeLogController } from './request-logging.js';
import { registerResponseCompression } from './response-compression.js';
import { upstreamBody } from './proxy-body.js';
import { forwardUpstreamResponseHeaders, prepareUpstreamRequestHeaders, refuseCookieCsrf } from './refresh-cookie-proxy.js';
import { idempotencyHeaders } from './idempotency-headers.js';
import { advisoriesFor, advisoryReplyHeaders, negotiateApiVersion, versionReplyHeaders } from './api-version.js';
import { readyUpstreamHonesty } from './ready-honesty.js';
import { edgeS2sFromEnv } from './s2s.js';
import { isS2sPath, opensToAnybody, resolve, resolveUpstreamBase, UPSTREAMS } from './routes.js';
import { withEdgeSpan } from './tracing.js';
import { userCopy } from './user-copy.js';
import { closeWhenAnswered, openWrites, registerProcessHooks, startTelemetry } from '@intafaced/telemetry';

endsPlainly();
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
  logger: { level: env.LOG_LEVEL, serializers: { ...EDGE_LOG_SERIALIZERS, err: logged.err } },
  logController: new EdgeLogController({ requestLogging: env.EDGE_REQUEST_LOGGING }),
  bodyLimit: env.EDGE_BODY_LIMIT_BYTES,
  ...REQUEST_ID_OPTIONS,
  ...(trustProxy.enabled ? { trustProxy: trustProxy.fastifyTrustProxy } : {}),
});

/** An update waits for every order that is under way, and not for a read that takes long, such as a public account being looked up. */
const READS_MS = 1_500;
const writes = openWrites();
app.addHook('onRequest', async (req, reply) => writes.heard(req.method, reply.raw));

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

/** A room that changes over to a new version is waited for. The app gives up on an answer after 15 seconds, and the room needs some of them. */
const shortAway = new ShortAway({ heldMs: 8_000 });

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

const sessionLive = sessionLiveCheck({
  identityUrl: env.IDENTITY_URL,
  identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
  s2s: edgeS2s,
  timeoutMs: env.EDGE_AUTHORITY_STRICT_TIMEOUT_MS,
  positiveCacheMs: 0,
});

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
const tradeUrl = process.env.TRADE_URL?.trim();
if (tradeUrl && edgeS2s) {
  const teller = new TradeStopTeller({
    tradeUrl,
    s2s: edgeS2s,
    state: killSwitches,
    warn: (err) => app.log.warn({ err }, 'edge.trade_stop_untold'),
  });
  teller.start();
  app.addHook('onClose', async () => teller.end());
}
const regionRefusals = new RegionRefusals(env.EDGE_REGION_REFUSALS_DIR, (err) =>
  app.log.error({ err: err instanceof Error ? messageOf(err) : 'unknown' }, 'edge: refused countries could not be written down'),
);
setInterval(() => void regionRefusals.flush(), 60_000).unref();
registerGeoBlockGuard(app, regionRefusals);
registerNetworkAccessGuard(app);
registerAdminRoutes(app, admin);

registerRateLimitsDoor(app, {
  tokens: tokenConfig,
  sessionLive,
  buckets: keyBuckets,
  costs: routeCosts,
  edgeLimit: rateLimit.enabled ? { max: rateLimit.max, windowMs: rateLimit.windowMs } : null,
});

registerRoomsDoor(app, {
  pages: pageRooms(env.EDGE_PAGE_ROOMS) ?? [],
  envLookup,
  appEnv: env.APP_ENV,
  isKilled: (module) => killSwitches.isKilled(module),
});

const platform = new PlatformWatch({ envLookup, appEnv: env.APP_ENV, isKilled: (module) => killSwitches.isKilled(module) });
platform.start();
app.addHook('onClose', async () => platform.end());
registerPlatformStatus(app, platform);

await app.register(async (api) => {
  api.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  api.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  registerKeyCallLog(api, {
    identityUrl: env.IDENTITY_URL,
    identityOwnershipSecret: env.IDENTITY_OWNERSHIP_SECRET,
    s2s: edgeS2s,
  });

  registerAccountCallLog(api, { dedupeGetMs: env.EDGE_REQUEST_LOGGING ? 0 : 60_000 });
  registerResponseCompression(api);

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
        error: userCopy(target.upstream.room ? 'edge.room_unavailable' : 'edge.upstream_unwired'),
        code: 'edge.upstream_unwired',
        module: target.upstream.module,
        ...(target.upstream.room ? { sent: false } : {}),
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
      return sendAuthorityUnavailable(reply);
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
    if (url.pathname.startsWith('/api/bank/card-art/')) {
      reply.header('Cache-Control', 'private, no-store');
      const finish =
        req.method === 'GET' && !isProductionPosture(process.env)
          ? await cardArt(req.url, exchanged.principal, env.EDGE_CARD_ART_DIR)
          : null;
      return finish ? reply.send(finish) : reply.code(404).send({ code: 'edge.no_route', error: userCopy('edge.no_route') });
    }

    if (!opensToAnybody(target) && !exchanged.principal) {
      return reply.code(401).send({ error: userCopy('edge.sign_in_required'), code: 'edge.sign_in_required' });
    }
    if (target.upstream.room && exchanged.principal?.kid) {
      return reply.code(API_KEY_DENIED.status).send(apiKeyRefusalBody(API_KEY_DENIED));
    }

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
        return sendAuthorityUnavailable(reply);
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
    const upstreamHeaders = {
      ...prepareUpstreamRequestHeaders(url.pathname, exchanged.headers),
      [REQUEST_ID_HEADER]: String(req.id),
      ...(killSwitches.decide(pathname, req.method).reason === 'exits-only' ? { [EXITS_ONLY_HEADER]: '1' } : {}),
    };

    return withEdgeSpan(
      'edge.proxy',
      {
        upstream: target.upstream.prefix,
        method: req.method,
        auth: exchanged.rejected ?? (exchanged.principal ? 'authenticated' : 'anonymous'),
      },
      async () => {
        let response: Response;
        let payload: Buffer | string;
        // A room may have done what it was asked to before its answer was lost. Only a line that never stood proves that it didn't.
        const roomFailed = (reached: boolean) =>
          reached && !['GET', 'HEAD'].includes(req.method)
            ? reply.code(502).send({ error: userCopy('edge.unanswered'), code: 'edge.unanswered' })
            : reply.code(502).send({
                error: userCopy('edge.room_unavailable'),
                code: 'edge.upstream_unavailable',
                ...(reached ? {} : { sent: false }),
              });
        try {
          const request = {
            method: req.method,
            headers: upstreamHeaders,
            redirect: 'error' as const,
            cache: 'no-store',
            ...(body === undefined ? {} : { body }),
          };
          const once = () => fetch(upstreamUrl, { ...request, signal: AbortSignal.timeout(env.UPSTREAM_TIMEOUT_MS) });
          response = await (target.upstream.room ? shortAway.ask(resolved.base, once, () => reply.raw.destroyed) : once());
          payload = response.status < 400 ? Buffer.from(await response.arrayBuffer()) : await response.text();
        } catch (err) {
          req.log.error({ err, upstream: target.upstream.prefix }, 'edge: upstream unreachable');
          if (target.upstream.room) return roomFailed(!neverSent(err));
          return reply.code(502).send({ error: userCopy('edge.upstream_unavailable'), code: 'edge.upstream_unavailable' });
        }
        // What a room refuses goes through as it is. A 500, and any other fault it doesn't word itself, says nothing of what was done before it,
        // and may tell of inside.
        if (target.upstream.room && (response.status === 500 || (response.status > 500 && !refusesItself(payload.toString())))) {
          req.log.error({ upstream: target.upstream.prefix, status: response.status }, 'edge: a room failed');
          return roomFailed(true);
        }
        const forwarded: Record<string, string | string[]> = {
          ...forwardUpstreamResponseHeaders(url.pathname, response.headers),
          ...idempotencyHeaders(url.pathname, response.headers),
        };
        if (Buffer.isBuffer(payload) && forwarded['content-type'] === 'application/json') {
          forwarded['content-type'] = 'application/json; charset=utf-8';
        }
        let sent = reply.code(response.status);
        for (const [name, value] of Object.entries(forwarded)) {
          sent = sent.header(name, value);
        }
        markProxied(req);
        return sent.send(payload);
      },
    );
  });
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT, routes: UPSTREAMS.length }, 'svc-edge ready');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      await closeWhenAnswered(app, 50, { waitMs: READS_MS, writes: writes.count });
      process.exit(0);
    })();
  });
}
