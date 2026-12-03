import { z } from 'zod';
import { baseEnvSchema, edgeEnvSchema, httpEnvSchema, loadEnv, otelEnvSchema, s2sEnvSchema } from '@intafaced/config';
import { sandboxHostsValid } from './gateway-plane.js';
import { edgeTrustProxyValid } from './trust-proxy.js';

/**
 * svc-edge environment.
 *
 * Composed from slices rather than `serviceEnvSchema`, and the omissions are
 * the point: **no `DATABASE_URL`, no `NATS_URL`, no `INTERNAL_SERVICE_SECRET`.**
 *
 * The edge owns no data and publishes no events — it verifies a token and
 * forwards a request. Giving it a database would eventually give it a table,
 * and giving it the service secret would let a compromised edge call
 * `ledger.post` directly rather than merely proxying to something that can.
 * The blast radius of the internet-facing component should be the smallest in
 * the fleet, and that is a property of what it is allowed to hold.
 */
const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(otelEnvSchema)
  // Signs the principal it forwards. Same value as every mounted service.
  .merge(edgeEnvSchema)
  // The edge's own service key (S2S v3). Unset S2S_AUTH_MODE leaves every call on its dedicated shared secret.
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-edge'),
      HTTP_PORT: z.coerce.number().int().default(4000),

      /**
       * Verifies the bearer token svc-identity issued. Must match
       * svc-identity's `JWT_ACCESS_SECRET` — a mismatch means every login
       * succeeds and every subsequent request is anonymous, which presents as
       * "logged in but nothing works".
       */
      JWT_ACCESS_SECRET: z.string().min(32),
      JWT_ISSUER: z.string().default('intafaced'),
      // Must match identity / platform default (`intafaced.api`) or all bearer
      // auth (including operator kill) fails closed with opaque 401s.
      JWT_AUDIENCE: z.string().default('intafaced.api'),
      JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),

      /**
       * Jurisdiction region, resolved server-side.
       *
       * Default `XX` is the platform UNRESOLVED sentinel (`UNRESOLVED_REGION` in
       * `@intafaced/config`) — not a restrictive jurisdiction. There is no matrix
       * entry for `XX`, so `checkAccess` falls through to `DEFAULT_MODULE_RULES`
       * (open defaults) and, for non-custodial protocol modules, still returns
       * `allowed.permissionless`. The decision now carries `regionResolved: false`
       * so that open outcome is distinguishable from a real code; set
       * `INTAFACED_REGION_FAIL_CLOSED=true` if a deployment must refuse instead
       * of falling open. Do not read `XX` as "safe default / locked down".
       *
       * ── READ THIS BEFORE TRUSTING ANY REGION-BASED CONTROL ─────────────────
       * IT IS ONE CONSTANT FOR EVERY REQUEST. The value is read once and stamped
       * onto the principal of every caller in the platform (`index.ts`, the
       * `exchangePrincipal` call). No geo-IP resolution exists anywhere in this
       * repo — no `cf-ipcountry`, no `x-vercel-ip-country`, no provider lookup.
       *
       * So sanctions screening and the jurisdiction matrix both work, and both
       * evaluate THE SAME SINGLE REGION for all traffic. A counsel-supplied
       * `INTAFACED_SANCTIONS_REGIONS` will never meet a real caller's actual
       * jurisdiction; it can only ever match if that jurisdiction happens to be
       * the one configured here. `assertScreeningConfigured()` passing at boot
       * means A LIST WAS SUPPLIED. It does not mean traffic is screened.
       *
       * Declared as §13 `socket.geo-region-resolution` (tooling/tracker/features.mjs).
       * Closing it is not a one-line header read: region must never come from
       * the caller — one who could set it would choose its own regulator — so it
       * needs a trusted upstream geo header, a stated precedence, proof the
       * header cannot be forged by reaching origin directly, and a fail-closed
       * answer when it is absent (`INTAFACED_REGION_FAIL_CLOSED` arms the
       * mechanism; per-request resolution still has to supply a real code).
       */
      DEFAULT_REGION: z.string().length(2).default('XX'),

      /** Upstream timeout. A hung service must not hold an edge connection open. */
      UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),

      /**
       * Cap on the per-request identity authority read for money modules, identity, ops and every
       * write. Strict: when identity cannot answer in time the request gets 503
       * `edge.authority_unavailable` and nothing runs.
       */
      EDGE_AUTHORITY_STRICT_TIMEOUT_MS: z.coerce.number().int().min(500).max(10_000).default(3000),
      /**
       * Higher cap for non-money reads (GET/HEAD to academy, blueprint, indexer, quant, support,
       * tax, notify) so a slow identity does not fail a page load.
       */
      EDGE_AUTHORITY_READ_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(8000),
      /**
       * Reuse of a positive authority answer for the SAME session, in ms. Capped at 1000: identity's
       * revocation lease is 5000 ms, and a revoked or ineligible answer is never cached.
       */
      EDGE_AUTHORITY_POSITIVE_CACHE_MS: z.coerce.number().int().min(0).max(1000).default(1000),

      /**
       * Where to exchange long-lived API keys (`ifc_…`) for short-lived JWTs.
       * Direct to svc-identity — never loop back through this edge (recursion).
       * Matches routes.ts IDENTITY_URL default.
       */
      IDENTITY_URL: z.string().url().default('http://localhost:4002'),

      /**
       * svc-matching health (venue halt-all consume). Unset skips — matching is
       * not proxied by this edge; do not invent a matching URL or operator.
       * Set → GET /health; missing `halted` refuses NEW orders (not live).
       * Never INTERNAL_SERVICE_SECRET (matching POST /halt-all is svc-trade).
       */
      MATCHING_URL: z.string().url().optional(),

      /**
       * Signs operator control calls to svc-matching as `svc-edge`.
       * Unset refuses `matching_credential_unconfigured` and names this key.
       * svc-matching today verifies every caller with the fleet
       * INTERNAL_SERVICE_SECRET and admits only svc-trade on these routes,
       * so this key must never be set to INTERNAL_SERVICE_SECRET. The routes
       * stay refusing (typed 502) until svc-matching has a per-caller key
       * and admits svc-edge. A blank value is not replaced with one.
       */
      MATCHING_EDGE_SIGNING_SECRET: z.string().min(32).optional(),

      /**
       * The protocol adapters' own status for the founder console (J-cex-spot-20 #3): svc-fix's listener that serves
       * `GET /internal/status` (its FIX sessions and CompID map) and svc-ws's `GET /internal/sbe/consumers`. Each read is
       * signed as `svc-edge` with that adapter's dedicated read key, never INTERNAL_SERVICE_SECRET. A blank URL or key
       * leaves that half of `/admin/trade-ops/adapters/status` refused by name (`fix_status_unconfigured`,
       * `ws_status_unconfigured`).
       */
      FIX_STATUS_URL: z.string().url().optional(),
      FIX_STATUS_READ_SECRET: z.string().min(32).optional(),
      WS_STATUS_URL: z.string().url().optional(),
      WS_STATUS_READ_SECRET: z.string().min(32).optional(),

      /**
       * The edge's Ed25519 signing key (PKCS8, base64url). Unset: the edge keeps signing the forwarded principal with
       * EDGE_PRINCIPAL_SECRET. Set it only once every receiver verifies with the public key, or they will refuse the
       * edge's requests. Held by svc-edge alone; no other service gets it. Needs EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS.
       */
      EDGE_PRINCIPAL_PRIVATE_KEY: z.string().min(40).optional(),
      /** How long a signed principal lives, in seconds. No default: required when the signing key is set. */
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(1).max(300).optional(),

      /**
       * Dedicated read key matching IDENTITY_EDGE_AUTHORITY_SECRET in identity.
       * Only currentAuthority POST and key metadata GET are authorized.
       * Missing key refuses authenticated forwarding; anonymous intake stays usable.
       * Never `INTERNAL_SERVICE_SECRET` or a trade/payment admission key.
       */
      IDENTITY_OWNERSHIP_SECRET: z.string().min(32).optional(),

      /**
       * svc-ledger's OPERATOR surface, for `/admin/ledger/*` (§14.6).
       *
       * A URL, not a credential — which is why it does not violate the rule at
       * the top of this file. The edge holds no secret of the ledger's and
       * cannot post to the money plane; it forwards the operator's own bearer
       * token to two named paths, and svc-ledger verifies it independently.
       * `/api/ledger` is still deliberately absent from the route table.
       *
       * Optional. Unset means the console is told the money-plane control is
       * unreachable, which is the honest answer and not the same as reporting
       * the platform healthy.
       */
      LEDGER_URL: z.string().url().optional(),

      /**
       * Optional path for kill-switch restart durability (JSON). Empty = memory
       * only. Multi-replica share still §13 residual — file is per process host.
       */
      EDGE_KILL_STATE_PATH: z.string().default('.data/edge-kill-state.json'),

      /** Compliance queue restart file. Empty keeps the queue in process memory. */
      EDGE_COMPLIANCE_QUEUE_PATH: z.string().default('.data/edge-compliance-queue.json'),

      /** Last successful ledger reconcile proxied by this edge. */
      EDGE_RECONCILE_LAST_PATH: z.string().default('.data/edge-reconcile-last.json'),

      /**
       * Request throttle (see `hardening.ts`). On by default: the front door
       * proxies to svc-identity, so "off" means unlimited password attempts.
       */
      EDGE_RATE_LIMIT_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      /**
       * Requests per window per client address, per replica (the address throttle in `hardening.ts`). Pair with
       * WINDOW_MS. An API key's own calls are metered by its token bucket instead (`EDGE_RATE_ROUTE_COSTS` and the
       * key's tier from identity, `rate-bucket.ts`).
       *
       * No git default: blank refuses boot (never invent 300). Owner may set
       * 300 explicitly. Counters are in-process, so the fleet's true allowance
       * is this times the replica count. Not a capacity limit — a per-replica
       * stuffing throttle.
       */
      EDGE_RATE_LIMIT_MAX: z.coerce.number().int().min(1),
      /**
       * Window length for EDGE_RATE_LIMIT_MAX. Pair: both required, neither
       * invented. Blank refuses boot (never invent 60000). Owner may set 60000.
       * Bounds are 1s–1h; they are not a default.
       */
      EDGE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000),

      /**
       * Owner value: what one API-key call costs from the key's token bucket, per route (DV-limits-01, J-developer-06).
       * JSON list of `{"route":"METHOD /path","cost":n}`; `*` stands for one path segment, a trailing `**` for the
       * rest, `*` as the method for any; the first row that matches wins. Published at `/api/edge/rate-limits/costs`.
       * NO DEFAULT. Blank: every key call at the trade and pay doors is refused `edge.cost_unset`; a call no row matches
       * is refused the same way. A value that does not parse stops the service (`parseRouteCosts`).
       */
      EDGE_RATE_ROUTE_COSTS: z.string().optional(),

      /**
       * Host header values (comma list, e.g. `sandbox.example:443`) that address the sandbox environment. A key's
       * environment is fixed at creation; a request whose host names the other environment is refused `env.mismatch`
       * before any scope work (gateway-plane.ts). Read from the raw Host header, never X-Forwarded-Host.
       *
       * No default: blank means no sandbox host, so every sandbox key is refused at every door. Owner value.
       */
      EDGE_SANDBOX_HOSTS: z.string().optional().refine(sandboxHostsValid, {
        message: 'EDGE_SANDBOX_HOSTS takes host[:port] entries only: no scheme, path, space or wildcard',
      }),

      /**
       * Who may set `X-Forwarded-For` and trusted geo headers (`trust-proxy.ts`).
       *
       * UNSET IS THE SAFE DEFAULT AND THE USELESS ONE, and both halves matter.
       * Trusting the header unconditionally lets any caller forge their own
       * identity and walk around the throttle one fake address at a time. Not
       * trusting it behind a proxy collapses every caller onto the proxy's
       * address, so the limit becomes one shared global budget — a control that
       * converts one attacker into an outage for everybody.
       *
       * There is no default that is right for both topologies, so there is no
       * clever default: state the proxy, or be told at boot what you actually
       * got (`rateLimitSummary`).
       *
       * Accepts comma-separated IPv4/IPv6 addresses or CIDRs only (prefix >= 1).
       * Blank or whitespace stays unset (`undefined`). Rejects `"true"`, `"false"`,
       * and hop counts like `"1"` (which cannot validate the immediate peer).
       */
      EDGE_TRUST_PROXY: z
        .string()
        .optional()
        .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()))
        .refine(edgeTrustProxyValid, {
          message: 'EDGE_TRUST_PROXY takes comma-separated IPv4/IPv6 addresses or CIDRs only (no "true" or hop count)',
        }),

      /**
       * Trusted geo country header name (mechanism half of socket.geo-region-resolution).
       *
       * Empty/unset → every request still stamps `DEFAULT_REGION` (constant).
       * Set (e.g. `cf-ipcountry`) **and** `EDGE_TRUST_PROXY` set → per-request
       * region from that header. Header without trustProxy is ignored (forge path).
       * Missing/invalid header → unresolved `XX` (regionResolved false).
       *
       * Never invents a geo vendor product or sanctions list content (Class X).
       */
      EDGE_GEO_COUNTRY_HEADER: z.string().optional(),

      /**
       * Max request body bytes the edge will parse before refusing with 413.
       *
       * No git default: blank refuses boot (never invent 1048576). Owner may
       * set 1048576 explicitly. Bounds 1 KiB–32 MiB are not a default.
       * Fastify's library default is ~1 MiB; this env is the owner-published
       * budget, not that constant. An oversized body is refused with 413
       * before principal exchange or upstream work, so it is not free CPU.
       * The proxy re-serialises with `JSON.stringify`, so this is also the
       * max JSON payload the edge will re-encode.
       */
      EDGE_BODY_LIMIT_BYTES: z.coerce
        .number()
        .int()
        .min(1024)
        .max(32 * 1024 * 1024),
    }),
  );

export const env = loadEnv(schema);
export type EdgeEnv = typeof env;
