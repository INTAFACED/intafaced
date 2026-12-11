import { z } from 'zod';
import { baseEnvSchema, httpEnvSchema, loadEnv, natsEnvSchema, otelEnvSchema, s2sEnvSchema } from '@intafaced/config';
import { normalizeIp } from './private/caller-ip.js';

const schema = baseEnvSchema
  .merge(otelEnvSchema)
  .merge(httpEnvSchema)
  .merge(natsEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-ws'),
      EDGE_ALLOWED_ORIGINS: z.string().optional(),
      IDENTITY_URL: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.string().optional()),
      IDENTITY_OWNERSHIP_SECRET: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.string().optional()),
      HTTP_PORT: z.coerce.number().int().default(4014),

      MATCHING_URL: z.string().url().default('http://localhost:4005'),

      TRADE_URL: z.string().url().default('http://localhost:4004'),

      /**
       * Owner-published L2 top-N window, per side.
       *
       * The snapshot AND every delta describe the same top-N window, so a level
       * pushed out of the window arrives as a removal and the client's book
       * stays exactly this deep. A client that wants more depth than this is
       * asking for a different product, not a bigger number.
       *
       * Blank / unset is unpublished — attach refuses `ws.depth_limit_unset`.
       * A git default of 50 looks published. Never invent a window. Owner may
       * set 50 explicitly.
       */
      WS_DEPTH_LIMIT: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1).max(500)]),
      ),

      WS_POLL_INTERVAL_MS: z.coerce.number().int().min(50).max(60_000).default(250),

      /**
       * Owner-published page for `GET /api/v1/markets?limit=` on svc-trade.
       * Blank / unset is unpublished — `HttpMarketRegistry` refuses
       * `ws.markets_list_limit_unset`. A git default of 50 looks published.
       * Never invent a listing page. Owner may set 50 explicitly.
       */
      WS_MARKETS_LIST_LIMIT: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1).max(500)]),
      ),

      WS_MARKETS_REFRESH_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),

      /**
       * Owner-published outbound socket buffer above which a client is
       * considered lagging. See `depth/hub.ts` for the policy this number
       * drives. It is bytes already handed to the kernel and not yet drained,
       * not a queue we keep — this service keeps no per-client replay queue.
       *
       * Blank / unset is unpublished — attach refuses `ws.high_water_bytes_unset`.
       * A git default of 1048576 looks published. Never invent a lag buffer
       * bound. Owner may set 1048576 explicitly.
       */
      WS_HIGH_WATER_BYTES: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(4_096)]),
      ),

      /**
       * Owner-published consecutive ticks a client may spend above the
       * high-water mark before it is disconnected. Blank / unset is
       * unpublished — attach refuses `ws.max_lag_ticks_unset`. A git default
       * of 20 looks published (~5 seconds at default poll cadence). Never
       * invent a lag bound. Owner may set 20 explicitly.
       */
      WS_MAX_LAG_TICKS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      /**
       * Owner-published max open sockets **per hub** on this replica (depth,
       * trade tape, private, and drop-copy each get their own ceiling of this
       * size — not a process-wide sum). Blank / unset is unpublished — attach
       * refuses `ws.max_connections_unset`. A git default of 5000 looks
       * published. Never invent a ceiling. Owner may set 5000 explicitly.
       */
      WS_MAX_CONNECTIONS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      WS_MAX_NEW_CONNECTIONS_PER_MINUTE: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      /**
       * Owner-published per-IP cap and storm ban on the public doors (`per-ip.ts`, DV-limits-03). Blank cap refuses
       * every public socket `ws.per_ip_cap_unset`; a blank storm count or ban time leaves the ban off, and says so on
       * `GET /policy`. Never invented.
       */
      WS_PER_IP_MAX_CONNECTIONS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),
      WS_PER_IP_STORMS_BEFORE_BAN: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),
      WS_PER_IP_BAN_SECONDS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),
      WS_TRUST_PROXY: z
        .string()
        .optional()
        .transform((v) =>
          (v ?? '')
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean),
        )
        .refine((list) => list.every((a) => normalizeIp(a) !== null), {
          message: 'WS_TRUST_PROXY takes exact IP addresses only, comma-separated',
        }),

      /**
       * Owner-published private / drop-copy max open sockets per authenticated
       * user on this replica. Stops one principal from filling
       * `WS_MAX_CONNECTIONS`. Blank / unset is unpublished — attach refuses
       * `ws.private_max_connections_per_user_unset`. A git default of 16 looks
       * published. Never invent a ceiling. Owner may set 16 explicitly.
       */
      WS_PRIVATE_MAX_CONNECTIONS_PER_USER: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      WS_HEARTBEAT_MS: z.coerce.number().int().min(1_000).default(30_000),

      /**
       * Owner-published public tape replay length, per watched market.
       *
       * Bound is memory, not correctness — a client that wants history longer
       * than this asks a different product, not a bigger number.
       *
       * Blank / unset is unpublished — attach refuses `ws.trade_recent_limit_unset`.
       * A git default of 50 looks published. Never invent a window. Owner may
       * set 50 explicitly.
       */
      WS_TRADE_RECENT_LIMIT: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(0).max(1_000)]),
      ),

      WS_TRADES_DURABLE: z.string().min(1).max(128).default('ws-trade-tape'),

      INTAFACED_SBE_JAVA: z.string().min(1).optional(),

      WS_STATUS_READ_SECRET: z.string().min(32).optional(),

      JWT_ACCESS_SECRET: z.string().min(32).optional(),
      JWT_ISSUER: z.string().default('intafaced'),
      JWT_AUDIENCE: z.string().default('intafaced.api'),
      WS_PRIVATE_ORDERS_DURABLE: z.string().min(1).max(128).default('ws-private-orders'),
      WS_DROP_COPY_DURABLE: z.string().min(1).max(128).default('ws-drop-copy-fills'),
      /**
       * Owner-published drop-copy session replay length, per watched user.
       * Not durable history — connect still watermarks incompleteness.
       *
       * Blank / unset is unpublished — attach refuses `ws.drop_copy_recent_limit_unset`.
       * A git default of 50 looks published. Never invent a window. Owner may
       * set 50 explicitly.
       */
      WS_DROP_COPY_RECENT_LIMIT: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(0).max(1_000)]),
      ),

      /**
       * MULTIPLEXED DOOR (`GET /stream` with no `market`) — see `mux/protocol.ts`.
       *
       * Owner-published ceiling on subscriptions (channels) one multiplexed
       * connection may hold. Blank / unset is unpublished — the connection is
       * closed 1008 `ws.close.mux_max_subscriptions_unset`. A git default of 64
       * looks published. Never invent a ceiling.
       */
      WS_MUX_MAX_SUBSCRIPTIONS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      /**
       * Owner-published inbound operation budget per multiplexed connection
       * (a token bucket: a subscribe of N channels costs N, uncapped). An
       * operation with more channels than this rate is refused `bad_request`
       * and closed 1008 `ws.close.mux_rate_limited`. Any later operation that
       * does not fit the remaining tokens closes the same way. Blank / unset is
       * unpublished — closed 1008 `ws.close.mux_max_ops_per_second_unset`.
       * Never invent a rate.
       */
      WS_MUX_MAX_OPS_PER_SECOND: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      /**
       * Seat pool for multiplexed subscriptions, per hub (depth, trades, ticker,
       * candles). Separate from `WS_MAX_CONNECTIONS`, which is the pool the
       * original `?market=` sockets use, so an anonymous multiplexed attach
       * cannot lock that door out. Blank / unset is unpublished — the attach
       * is refused `ws.close.mux_max_seats_unset`. Never invent a pool size.
       */
      WS_MUX_MAX_SEATS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      /**
       * How long a multiplexed socket may hold no subscription before it is
       * closed 1008 `ws.close.mux_idle`. Blank / unset is unpublished. Startup
       * then uses a connection idle setting if this service has one, and
       * otherwise refuses to mount the multiplexed door. Heartbeat is a ping
       * cadence, not that setting. Never invent a timeout.
       */
      WS_MUX_IDLE_MS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),

      WS_TICKER_THROTTLE_MS: z.coerce.number().int().min(100).max(60_000).default(1_000),

      WS_TICKER_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(1_000),

      WS_CANDLE_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(2_000),

      WS_GATEWAY_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      WS_COD_MIN_LEASE_MS: z.preprocess((v) => {
        if (v === undefined || v === null || v === '') return undefined;
        const n = typeof v === 'number' ? v : Number(v);
        return Number.isInteger(n) && n > 0 ? n : undefined;
      }, z.number().int().positive().optional()),
      WS_COD_MAX_LEASE_MS: z.preprocess((v) => {
        if (v === undefined || v === null || v === '') return undefined;
        const n = typeof v === 'number' ? v : Number(v);
        return Number.isInteger(n) && n > 0 ? n : undefined;
      }, z.number().int().positive().optional()),

      /**
       * How old a futures mark may be before `futures.mark.<symbol>` sends
       * nothing. Blank / unset is unpublished — subscribe refuses
       * `ws.freshness_limit_unset`. Never invent 300.
       */
      WS_MARK_FRESHNESS_SECONDS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.union([z.undefined(), z.coerce.number().int().min(1)]),
      ),
    }),
  );

export const env = loadEnv(schema);
export type Env = typeof env;
