import Fastify from 'fastify';
import { urlForLog } from '@intafaced/config';
import { JetStreamEventBus, type Subscription } from '@intafaced/events';
import { JAVA_ENV } from '@intafaced/sbe-codec';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { env } from './env.js';
import { createBusLifecycle } from './bus-lifecycle.js';
import { attachBusHalf, closeBusSession } from './bus-session-close.js';
import { DepthHub } from './depth/hub.js';
import { NativeL3Hub } from './depth/l3-hub.js';
import { DepthPoller } from './depth/poller.js';
import { HttpMarketRegistry, UnionMarketRegistry } from './depth/registry.js';
import { HttpDepthSource } from './depth/source.js';
import { VenueBookPush } from './depth/venue-push.js';
import {
  VenueMarketRegistry,
  VenueOrEngineCandleSource,
  VenueOrEngineDepthSource,
  VenueOrEngineMarketDirectory,
  VenueOrEngineTickerSource,
} from './venue-source.js';
import { registerRoutes } from './routes.js';
import { TradeHub } from './trade/hub.js';
import { VenueTradesPush } from './trade/venue-push.js';
import { subscribeTradeTape } from './trade/source.js';
import { PrivateOrderHub } from './private/hub.js';
import { PositionsStream } from './private/positions-stream.js';
import { tryAttachPrivate, type PrivateAttachments } from './private/source.js';
import { HttpFuturesMarkFeed } from './public/futures-mark.js';
import { DropCopyHub } from './drop-copy/hub.js';
import { tryAttachDropCopy, type DropCopyAttachments } from './drop-copy/source.js';
import { WS_COPY } from './copy.js';
import { registerSignalShutdown } from './signal-shutdown.js';
import { createPrivateWebSocketGateway, redactAccessTokenQuery } from './private/gateway.js';
import { createIdentityAuthorityClient } from './private/authority.js';
import { createDropCopyWebSocketGateway } from './drop-copy/gateway.js';
import { HttpPrivateBookPort } from './private/book.js';
import { leaseRangeFromEnv } from './private/cod.js';
import { HttpTradeCancelPort } from './private/cod-cancel.js';
import { NewConnectionWindow } from './new-connection-window.js';
import { PerIpGuard } from './per-ip.js';
import { createWebSocketGateway } from './ws/gateway.js';
import { SbeConsumers, registerSbeStatusDoor } from './sbe-consumers.js';
import { customerOriginsFromEnv } from './customer-origin.js';
import { CandleHub } from './mux/candle-hub.js';
import { createMuxGateway, type MuxGateway } from './mux/gateway.js';
import { MUX_IDLE_UNSET, resolveMuxIdleMs } from './mux/idle.js';
import { MuxPoller } from './mux/poller.js';
import { PriceHub } from './mux/price-hub.js';
import { VenuePrices } from './mux/venue-prices.js';
import { HubMarketResolver } from './mux/resolver.js';
import { HttpCandleSource, HttpMarketDirectory, HttpTickerSource } from './mux/sources.js';
import { TickerHub } from './mux/ticker-hub.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { WS_SBE_UNLINKED, serviceSbeCodec } from './sbe-runtime.js';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const engineSource = new HttpDepthSource({ baseUrl: env.MATCHING_URL });
const venueFeed = { tradeUrl: env.TRADE_URL };
const source = new VenueOrEngineDepthSource(engineSource, venueFeed);

const sbe = serviceSbeCodec(env.INTAFACED_SBE_JAVA);

const app = Fastify({
  logger: {
    level: env.LOG_LEVEL,
    serializers: {
      req(request) {
        return {
          method: request.method,
          url: redactAccessTokenQuery(request.url ?? ''),
          host: request.headers.host,
          remoteAddress: request.socket?.remoteAddress,
          remotePort: request.socket?.remotePort,
        };
      },
    },
  },
});

if (!sbe.linked) {
  app.log.warn(
    { code: WS_SBE_UNLINKED, pinned: env.INTAFACED_SBE_JAVA ?? null },
    'svc-ws: no SBE codec (INTAFACED_SBE_JAVA unset, or its jar or Java missing) — the SBE doors refuse depth.sbe_unavailable',
  );
}

const registry = new UnionMarketRegistry(
  [
    { name: 'svc-trade-venue', registry: new VenueMarketRegistry({ ...venueFeed, log: app.log }) },
    { name: 'svc-trade', registry: new HttpMarketRegistry({ baseUrl: env.TRADE_URL, marketsLimit: env.WS_MARKETS_LIST_LIMIT }) },
    { name: 'svc-matching', registry: source },
  ],
  app.log,
);

const positionsStream = new PositionsStream();

const privateOrderHub = new PrivateOrderHub(
  {
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MAX_CONNECTIONS,
    maxConnectionsPerUser: env.WS_PRIVATE_MAX_CONNECTIONS_PER_USER,
  },
  app.log,
);

const dropCopyHub = new DropCopyHub(
  {
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MAX_CONNECTIONS,
    maxConnectionsPerUser: env.WS_PRIVATE_MAX_CONNECTIONS_PER_USER,
    recentLimit: env.WS_DROP_COPY_RECENT_LIMIT,
  },
  app.log,
);

const hub = new DepthHub(
  source,
  {
    depthLimit: env.WS_DEPTH_LIMIT,
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MAX_CONNECTIONS,
    muxMaxConnections: env.WS_MUX_MAX_SEATS,
    marketsRefreshMs: env.WS_MARKETS_REFRESH_MS,
    registry,
    onMatchingAvailabilityChange: (available) => {
      if (available) privateOrderHub.noteEngineUp();
      else privateOrderHub.markEngineUnavailable();
    },
    onMatchingTradingChange: (marketId, code, confirmedOpen) => {
      privateOrderHub.noteMatchingTrading(marketId, code, confirmedOpen);
    },
  },
  app.log,
);

const l3Hub = new NativeL3Hub(
  source,
  {
    depthLimit: env.WS_DEPTH_LIMIT,
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MAX_CONNECTIONS,
    ensureKnownMarket: (marketId) => hub.ensureKnownMarket(marketId),
  },
  app.log,
);

const tradeHub = new TradeHub(
  {
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MAX_CONNECTIONS,
    muxMaxConnections: env.WS_MUX_MAX_SEATS,
    recentLimit: env.WS_TRADE_RECENT_LIMIT,
    ensureKnownMarket: (marketId) => hub.ensureKnownMarket(marketId),
    onWatched: (markets) => venueTrades.want(markets),
  },
  app.log,
);

const venueTrades = new VenueTradesPush(
  { tradeUrl: env.TRADE_URL, log: app.log },
  {
    prints: (_marketId, prints) => {
      for (const print of prints) tradeHub.ingestVenue(print);
    },
    status: (marketId, code) => tradeHub.status(marketId, code),
  },
);

const marketDirectory = new VenueOrEngineMarketDirectory(
  new HttpMarketDirectory({
    baseUrl: env.TRADE_URL,
    marketsLimit: env.WS_MARKETS_LIST_LIMIT,
    ttlMs: env.WS_MARKETS_REFRESH_MS,
    log: app.log,
  }),
  { ...venueFeed, log: app.log },
);

const tickerHub = new TickerHub(
  {
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MUX_MAX_SEATS,
    throttleMs: env.WS_TICKER_THROTTLE_MS,
    onDemand: () => void muxPoller.demandTickers(),
  },
  app.log,
);

const candleHub = new CandleHub(
  {
    highWaterBytes: env.WS_HIGH_WATER_BYTES,
    maxLagTicks: env.WS_MAX_LAG_TICKS,
    maxConnections: env.WS_MUX_MAX_SEATS,
    retainMs: env.WS_CANDLE_POLL_MS,
    onDemand: (marketId, interval) => void muxPoller.demandCandle(marketId, interval),
  },
  app.log,
);

const priceHub = new PriceHub({
  highWaterBytes: env.WS_HIGH_WATER_BYTES,
  maxLagTicks: env.WS_MAX_LAG_TICKS,
  maxConnections: env.WS_MUX_MAX_SEATS,
  onWatched: (watched) => venuePrices.want(watched),
});
const venuePrices = new VenuePrices({ tradeUrl: env.TRADE_URL, log: app.log }, priceHub);

const muxPoller = new MuxPoller(
  {
    tickers: tickerHub,
    candles: candleHub,
    tickerSource: new VenueOrEngineTickerSource(
      new HttpTickerSource({ baseUrl: env.TRADE_URL, marketsLimit: env.WS_MARKETS_LIST_LIMIT, log: app.log }),
      { ...venueFeed, log: app.log },
    ),
    candleSource: new VenueOrEngineCandleSource(new HttpCandleSource({ baseUrl: env.TRADE_URL, log: app.log }), {
      ...venueFeed,
      log: app.log,
    }),
    directory: marketDirectory,
  },
  { tickerPollMs: env.WS_TICKER_POLL_MS, candlePollMs: env.WS_CANDLE_POLL_MS, flushMs: 250 },
  app.log,
);

const muxIdleMs = resolveMuxIdleMs(env.WS_MUX_IDLE_MS, undefined);
let muxGateway: MuxGateway | null = null;
if (muxIdleMs === undefined) {
  app.log.error(
    { code: MUX_IDLE_UNSET },
    'svc-ws: multiplexed door not started — WS_MUX_IDLE_MS is blank and no connection idle setting exists',
  );
} else {
  muxGateway = createMuxGateway({
    session: {
      depth: hub,
      trades: tradeHub,
      tickers: tickerHub,
      candles: candleHub,
      prices: priceHub,
      resolver: new HubMarketResolver(hub, marketDirectory),
      maxSubscriptions: env.WS_MUX_MAX_SUBSCRIPTIONS,
      maxOpsPerSecond: env.WS_MUX_MAX_OPS_PER_SECOND,
      highWaterBytes: env.WS_HIGH_WATER_BYTES,
      idleMs: muxIdleMs,
      log: app.log,
      markFeed: new HttpFuturesMarkFeed({ baseUrl: env.TRADE_URL }),
      markFreshnessSeconds: env.WS_MARK_FRESHNESS_SECONDS,
    },
    maxConnections: env.WS_MAX_CONNECTIONS,
    heartbeatMs: env.WS_HEARTBEAT_MS,
    compression: env.WS_COMPRESSION_ENABLED,
    log: app.log,
  });
}

const privateTokens =
  env.JWT_ACCESS_SECRET === undefined
    ? null
    : {
        secret: env.JWT_ACCESS_SECRET,
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
        accessTtlSeconds: 900,
      };

const identityUrl = env.IDENTITY_URL;
const identityOwnershipSecret = env.IDENTITY_OWNERSHIP_SECRET;
const s2s = s2sFromEnv(env, 'svc-ws');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const authority = (() => {
  if (!identityUrl || !identityOwnershipSecret) return null;
  try {
    return createIdentityAuthorityClient({ baseUrl: identityUrl, secret: identityOwnershipSecret, s2s: s2sKey });
  } catch {
    return null;
  }
})();

let enabled = env.WS_GATEWAY_ENABLED;
const isEnabled = () => enabled;

const busLifecycle = createBusLifecycle({
  log: app.log,
  attempt: async () => {
    const connected = await JetStreamEventBus.connect({
      servers: env.NATS_URL,
      producer: env.SERVICE_NAME,
      streamPrefix: env.NATS_STREAM_PREFIX,
      ownedStreams: [],
    });
    let tradeSub: Subscription | null = null;
    let privateHalf: PrivateAttachments | null = null;
    let dropHalf: DropCopyAttachments | null = null;
    let sessionClosed = false;
    const attachPrivate = () =>
      attachBusHalf({
        attach: () =>
          tryAttachPrivate({
            bus: connected,
            hub: privateOrderHub,
            durable: env.WS_PRIVATE_ORDERS_DURABLE,
            log: app.log,
            positions: positionsStream,
          }),
        isClosed: () => sessionClosed,
        unsubscribe: async (half) => {
          await half.orders.unsubscribe().catch(() => undefined);
          await half.fills.unsubscribe().catch(() => undefined);
          await half.positions.unsubscribe().catch(() => undefined);
          await half.balances.unsubscribe().catch(() => undefined);
        },
        announce: () => privateOrderHub.announceBus(true),
      });
    const attachDropCopy = () =>
      attachBusHalf({
        attach: () =>
          tryAttachDropCopy({
            bus: connected,
            hub: dropCopyHub,
            durable: env.WS_DROP_COPY_DURABLE,
            log: app.log,
          }),
        isClosed: () => sessionClosed,
        unsubscribe: (half) => half.fills.unsubscribe(),
        announce: () => dropCopyHub.announceBus(true),
      });
    try {
      tradeSub = await subscribeTradeTape({
        bus: connected,
        hub: tradeHub,
        durable: env.WS_TRADES_DURABLE,
        log: app.log,
      });
    } catch (err) {
      await connected.close().catch(() => undefined);
      throw err;
    }

    if (privateTokens) {
      privateHalf = await attachPrivate();
      dropHalf = await attachDropCopy();
    }

    return {
      tradesUp: tradeSub !== null,
      privateUp: privateHalf !== null,
      dropCopyUp: dropHalf !== null,
      sessionLost: connected.whenClosed(),
      retryPrivate: privateTokens
        ? async () => {
            const attached = await attachPrivate();
            if (sessionClosed) return false;
            privateHalf = attached;
            return attached !== null;
          }
        : undefined,
      retryDropCopy: privateTokens
        ? async () => {
            const attached = await attachDropCopy();
            if (sessionClosed) return false;
            dropHalf = attached;
            return attached !== null;
          }
        : undefined,
      close: async () => {
        sessionClosed = true;
        await closeBusSession({
          privateHub: privateOrderHub,
          dropCopyHub,
          unsubscribe: [
            async () => {
              await tradeSub?.unsubscribe();
            },
            async () => {
              await privateHalf?.orders.unsubscribe();
            },
            async () => {
              await privateHalf?.fills.unsubscribe();
            },
            async () => {
              await privateHalf?.positions.unsubscribe();
            },
            async () => {
              await privateHalf?.balances.unsubscribe();
            },
            async () => {
              await dropHalf?.fills.unsubscribe();
            },
          ],
          disconnect: () => connected.close(),
        });
      },
    };
  },
});

const venueBooks = new VenueBookPush(
  { tradeUrl: env.TRADE_URL, log: app.log },
  {
    book: (snapshot) => poller.pushed(snapshot),
    down: (marketId, err) => poller.pushDown(marketId, err),
  },
);

const poller = new DepthPoller(
  source,
  hub,
  {
    push: { books: venueBooks, engine: engineSource },
    intervalMs: env.WS_POLL_INTERVAL_MS,
    depthLimit: env.WS_DEPTH_LIMIT,
    marketsRefreshMs: env.WS_MARKETS_REFRESH_MS,
    probePrivate: {
      connections: () => privateOrderHub.connections,
      markDown: () => privateOrderHub.markEngineUnavailable(),
      markUp: () => privateOrderHub.noteEngineUp(),
      markTrading: (marketId, code, confirmedOpen) => privateOrderHub.noteMatchingTrading(marketId, code, confirmedOpen),
    },
    l3Hub,
  },
  app.log,
);

const perIp = new PerIpGuard({
  maxConnections: env.WS_PER_IP_MAX_CONNECTIONS,
  stormsBeforeBan: env.WS_PER_IP_STORMS_BEFORE_BAN,
  banSeconds: env.WS_PER_IP_BAN_SECONDS,
});

registerRoutes(app, {
  perIpPolicy: () => perIp.view(),
  hub,
  l3Hub,
  tradeHub,
  privateHub: privateOrderHub,
  dropCopyHub,
  ...(muxGateway ? { mux: { gateway: muxGateway, tickerHub, candleHub } } : {}),
  source,
  depthLimit: env.WS_DEPTH_LIMIT,
  serviceName: env.SERVICE_NAME,
  upstream: urlForLog(env.MATCHING_URL) ?? '',
  enabled: isEnabled,
  tradesBus: busLifecycle.tradesBus,
  privateBus: busLifecycle.privateBus,
  privateAuthorityConfigured: () => authority !== null,
  dropCopyBus: busLifecycle.dropCopyBus,
  pollMs: env.WS_POLL_INTERVAL_MS,
  timing: { heartbeatMs: env.WS_HEARTBEAT_MS, muxIdleMs },
  compression: () => env.WS_COMPRESSION_ENABLED,
  sbe,
});
const sbeConsumers = new SbeConsumers();
registerSbeStatusDoor(app, {
  consumers: sbeConsumers,
  secret: env.WS_STATUS_READ_SECRET,
  verifier: s2s.serviceVerifier,
  mode: s2s.s2sMode,
  codecLinked: () => sbe.linked,
});

await hub.refreshMarkets().catch((err: unknown) => {
  app.log.warn(
    { err: String(err), listing: urlForLog(env.TRADE_URL), engine: urlForLog(env.MATCHING_URL) },
    'svc-ws: could not read the market list at boot — will retry on the timer',
  );
});

busLifecycle.start();

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });

const newConnections = new NewConnectionWindow(env.WS_MAX_NEW_CONNECTIONS_PER_MINUTE);
const gateway = createWebSocketGateway({
  server: app.server,
  hub,
  tradeHub,
  l3Hub,
  ...(muxGateway ? { mux: muxGateway } : {}),
  heartbeatMs: env.WS_HEARTBEAT_MS,
  log: app.log,
  enabled: isEnabled,
  admitNewConnection: () => newConnections.admit(),
  admitAddress: (address) => perIp.admit(address),
  trustedProxies: env.WS_TRUST_PROXY,
  sbeConsumers,
  sbe,
  compression: env.WS_COMPRESSION_ENABLED,
});

const customerOrigins = customerOriginsFromEnv(env);

const privateGateway = createPrivateWebSocketGateway({
  server: app.server,
  hub: privateOrderHub,
  heartbeatMs: env.WS_HEARTBEAT_MS,
  log: app.log,
  enabled: isEnabled,
  tokens: privateTokens,
  busAttached: busLifecycle.privateBus,
  book: new HttpPrivateBookPort({ baseUrl: env.TRADE_URL }),
  codRange: leaseRangeFromEnv(env.WS_COD_MIN_LEASE_MS, env.WS_COD_MAX_LEASE_MS),
  tradeCancel: new HttpTradeCancelPort({ baseUrl: env.TRADE_URL }),
  authority,
  customerOrigins,
  trustedProxies: env.WS_TRUST_PROXY,
  positions: positionsStream,
});

const dropCopyGateway = createDropCopyWebSocketGateway({
  server: app.server,
  hub: dropCopyHub,
  heartbeatMs: env.WS_HEARTBEAT_MS,
  log: app.log,
  enabled: isEnabled,
  tokens: privateTokens,
  authority,
  customerOrigins,
  trustedProxies: env.WS_TRUST_PROXY,
});

poller.start();
muxPoller.start();

app.log.info(
  {
    port: env.HTTP_PORT,
    upstream: urlForLog(env.MATCHING_URL),
    listing: urlForLog(env.TRADE_URL),
    markets: hub.knownMarkets.length,
    depthLimit: env.WS_DEPTH_LIMIT,
    pollMs: env.WS_POLL_INTERVAL_MS,
    trades: busLifecycle.tradesBus(),
    privateOrders: busLifecycle.privateBus() && privateTokens !== null && authority !== null,
    privatePositions: busLifecycle.privateBus() && privateTokens !== null && authority !== null,
    dropCopy: busLifecycle.dropCopyBus() && privateTokens !== null && authority !== null,
    enabled,
    sbeLinked: sbe.linked,
    sbeJava: process.env[JAVA_ENV] ?? null,
  },
  'svc-ws ready — depth + trade tape + private orders/fills/positions + drop-copy',
);

registerSignalShutdown(
  {
    on(signal, listener) {
      process.on(signal, listener);
    },
  },
  {
    disable() {
      enabled = false;
    },
    stopPoller() {
      poller.stop();
      muxPoller.stop();
      venueTrades.stop();
      venuePrices.want(false);
    },
    stopBus() {
      return busLifecycle.stop();
    },
    closeGateway(reason) {
      return gateway.close(reason);
    },
    closePrivateGateway(reason) {
      return privateGateway.close(reason);
    },
    closeDropCopyGateway(reason) {
      return dropCopyGateway.close(reason);
    },
    closeApp() {
      return app.close();
    },
  },
  (code) => {
    process.exit(code);
  },
  WS_COPY.shuttingDown,
);
