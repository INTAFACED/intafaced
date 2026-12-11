import { z } from 'zod';
import { baseEnvSchema, edgeEnvSchema, httpEnvSchema, loadEnv, otelEnvSchema, s2sEnvSchema } from '@intafaced/config';
import { sandboxHostsValid } from './gateway-plane.js';
import { edgeTrustProxyValid } from './trust-proxy.js';

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(otelEnvSchema)
  .merge(edgeEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-edge'),
      HTTP_PORT: z.coerce.number().int().default(4000),

      JWT_ACCESS_SECRET: z.string().min(32),
      JWT_ISSUER: z.string().default('intafaced'),
      JWT_AUDIENCE: z.string().default('intafaced.api'),
      JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),

      DEFAULT_REGION: z.string().length(2).default('XX'),

      UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),

      EDGE_AUTHORITY_STRICT_TIMEOUT_MS: z.coerce.number().int().min(500).max(10_000).default(3000),
      EDGE_AUTHORITY_READ_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(8000),
      EDGE_AUTHORITY_POSITIVE_CACHE_MS: z.coerce.number().int().min(0).max(1000).default(1000),

      IDENTITY_URL: z.string().url().default('http://localhost:4002'),

      MATCHING_URL: z.string().url().optional(),

      MATCHING_EDGE_SIGNING_SECRET: z.string().min(32).optional(),

      WS_STATUS_URL: z.string().url().optional(),
      WS_STATUS_READ_SECRET: z.string().min(32).optional(),

      EDGE_PRINCIPAL_PRIVATE_KEY: z.string().min(40).optional(),
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(1).max(300).optional(),

      IDENTITY_OWNERSHIP_SECRET: z.string().min(32).optional(),

      LEDGER_URL: z.string().url().optional(),

      EDGE_KILL_STATE_PATH: z.string().default('.data/edge-kill-state.json'),

      EDGE_COMPLIANCE_QUEUE_PATH: z.string().default('.data/edge-compliance-queue.json'),

      EDGE_RECONCILE_LAST_PATH: z.string().default('.data/edge-reconcile-last.json'),

      EDGE_RATE_LIMIT_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      EDGE_RATE_LIMIT_MAX: z.coerce.number().int().min(1),
      EDGE_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000),

      /**
       * Owner value: what one API-key call costs from the key's token bucket, per route (DV-limits-01, J-developer-06).
       * JSON list of `{"route":"METHOD /path","cost":n}`; `*` stands for one path segment, a trailing `**` for the
       * rest, `*` as the method for any; the first row that matches wins. Published at `/api/edge/rate-limits/costs`.
       * NO DEFAULT. Blank: every key call at the trade and pay doors is refused `edge.cost_unset`; a call no row matches
       * is refused the same way. A value that does not parse stops the service (`parseRouteCosts`).
       */
      EDGE_RATE_ROUTE_COSTS: z.string().optional(),

      EDGE_SANDBOX_HOSTS: z.string().optional().refine(sandboxHostsValid, {
        message: 'EDGE_SANDBOX_HOSTS takes host[:port] entries only: no scheme, path, space or wildcard',
      }),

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

      EDGE_BODY_LIMIT_BYTES: z.coerce
        .number()
        .int()
        .min(1024)
        .max(32 * 1024 * 1024),
    }),
  );

export const env = loadEnv(schema);
export type EdgeEnv = typeof env;
