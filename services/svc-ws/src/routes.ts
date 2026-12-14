import type { PerIpPolicyView } from './per-ip.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { sbeCodec, type SbeCodec } from '@intafaced/sbe-codec';
import { registerHttpCompression } from './compression.js';
import { DEPTH_ENGINE_UNAVAILABLE, snapshotHasRestingDepth, toSnapshot, type DepthHub } from './depth/hub.js';
import type { NativeL3Hub } from './depth/l3-hub.js';
import { DepthL3UnavailableError, DepthNoBookError, DepthSourceError, type DepthSource } from './depth/source.js';
import type { TradeHub } from './trade/hub.js';
import type { CandleHub } from './mux/candle-hub.js';
import type { MuxGateway } from './mux/gateway.js';
import type { TickerHub } from './mux/ticker-hub.js';
import type { DropCopyHub } from './drop-copy/hub.js';
import type { PrivateOrderHub } from './private/hub.js';
import { withWsSpan } from './tracing.js';
import { streamInventory } from './stream-inventory.js';
import {
  DEPTH_L3_UNAVAILABLE,
  DEPTH_SBE_UNAVAILABLE,
  DEPTH_TRANSPORT_POLL,
  MARKET_DATA_FEED_REFUSE_HTTP,
  TRADES_TRANSPORT_PUSH,
  describeGatewayPolicy,
  isNativeL3Ask,
  isPublicSbeL2Ask,
  marketDataFeedRefuse,
  marketDataFeedRefusePayload,
  sbeL2EntitlementRefuse,
} from './gateway-policy.js';
import { concatenatePayloads, encodeL2Snapshot } from './sbe-l2-tape.js';
import {
  isPublishedDepthLimit,
  nativeL3HasRestingDepth,
  windowDepthSnapshot,
  windowNativeL3Queue,
  WS_DEPTH_LIMIT_UNSET,
} from './depth-limit.js';
import { snapshotIsCrossed } from './depth/crossed.js';
import { isPublishedTradeRecentLimit, WS_TRADE_RECENT_LIMIT_UNSET } from './trade-recent-limit.js';

const MARKET_ID = /^[A-Za-z0-9._:-]{1,64}$/;

function queryOf(url: string | undefined): URLSearchParams {
  const q = (url ?? '').indexOf('?');
  return q === -1 ? new URLSearchParams() : new URLSearchParams(url!.slice(q + 1));
}

export interface RouteOptions {
  readonly hub: DepthHub;
  readonly l3Hub?: NativeL3Hub;
  readonly tradeHub: TradeHub;
  readonly privateHub: PrivateOrderHub;
  readonly dropCopyHub?: DropCopyHub;
  readonly source: DepthSource;
  readonly depthLimit: number | undefined;
  readonly serviceName: string;
  readonly upstream: string;
  readonly enabled: () => boolean;
  readonly tradesBus: () => boolean;
  readonly privateBus: () => boolean;
  readonly privateAuthorityConfigured?: () => boolean;
  readonly dropCopyBus?: () => boolean;
  readonly sbe?: SbeCodec;
  readonly pollMs?: number;
  readonly mux?: { readonly gateway: MuxGateway; readonly tickerHub: TickerHub; readonly candleHub: CandleHub };
  readonly timing?: { readonly heartbeatMs: number; readonly muxIdleMs: number | undefined };
  readonly perIpPolicy?: () => PerIpPolicyView;
  readonly compression?: () => boolean;
}

function sendL2Sbe(
  reply: FastifyReply,
  codec: SbeCodec,
  snap: {
    marketId: string;
    sequence: number | string;
    bids: readonly (readonly [string, string])[];
    asks: readonly (readonly [string, string])[];
  },
) {
  if (!codec.linked) {
    return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(DEPTH_SBE_UNAVAILABLE));
  }
  const encoded = encodeL2Snapshot(codec, snap);
  if (!encoded.ok) {
    return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send({
      type: 'status',
      code: encoded.reason,
      message: encoded.message,
    });
  }
  reply.header('content-type', 'application/octet-stream');
  reply.header('x-intafaced-book', 'L2');
  reply.header('x-intafaced-template', 'DepthLevel');
  return reply.code(200).send(concatenatePayloads(encoded.payloads));
}

export function registerRoutes(app: FastifyInstance, options: RouteOptions): void {
  const {
    hub,
    l3Hub,
    tradeHub,
    privateHub,
    dropCopyHub,
    source,
    depthLimit,
    serviceName,
    upstream,
    enabled,
    tradesBus,
    privateBus,
    dropCopyBus = () => false,
    sbe = sbeCodec,
    pollMs = 250,
    mux,
    compression = () => true,
  } = options;

  registerHttpCompression(app, compression);

  app.get('/health', async () => ({
    ok: true,
    service: serviceName,
    enabled: enabled(),
    connections:
      hub.connections + (l3Hub?.connections ?? 0) + tradeHub.connections + privateHub.connections + (dropCopyHub?.connections ?? 0),
    depthConnections: hub.connections,
    l3Connections: l3Hub?.connections ?? 0,
    tradeConnections: tradeHub.connections,
    privateConnections: privateHub.connections,
    dropCopyConnections: dropCopyHub?.connections ?? 0,
    tradesBus: tradesBus(),
    privateBus: privateBus(),
    privateAuthorityConfigured: options.privateAuthorityConfigured?.() ?? false,
    dropCopyBus: dropCopyBus(),
    depthTransport: DEPTH_TRANSPORT_POLL,
    l3Transport: DEPTH_TRANSPORT_POLL,
    tradesTransport: TRADES_TRANSPORT_PUSH,
    privateTransport: TRADES_TRANSPORT_PUSH,
    dropCopyTransport: TRADES_TRANSPORT_PUSH,
    pollMs,
    capacity: {
      depth: { connections: hub.connections - hub.muxConnections, maxConnections: hub.maxConnections ?? null },
      trades: { connections: tradeHub.connections - tradeHub.muxConnections, maxConnections: tradeHub.maxConnections ?? null },
      private: {
        connections: privateHub.connections,
        maxConnections: privateHub.maxConnections ?? null,
        maxConnectionsPerUser: privateHub.maxConnectionsPerUser ?? null,
      },
      dropCopy: {
        connections: dropCopyHub?.connections ?? 0,
        maxConnections: dropCopyHub?.maxConnections ?? null,
        maxConnectionsPerUser: dropCopyHub?.maxConnectionsPerUser ?? null,
      },
      ...(mux
        ? {
            mux: {
              connections: mux.gateway.connections,
              maxConnections: mux.gateway.maxConnections ?? null,
              subscriptions: mux.gateway.subscriptions,
              seats: {
                depth: { used: hub.muxConnections, max: hub.muxMaxConnections ?? null },
                trades: { used: tradeHub.muxConnections, max: tradeHub.muxMaxConnections ?? null },
                tickers: { used: mux.tickerHub.connections, max: mux.tickerHub.maxConnections ?? null },
                candles: { used: mux.candleHub.connections, max: mux.candleHub.maxConnections ?? null },
              },
              tickers: mux.tickerHub.stats,
              candles: mux.candleHub.stats,
            },
          }
        : {}),
    },
  }));

  app.get('/ready', async (_req, reply) => {
    if (!enabled()) return reply.code(503).send({ ready: false, reason: 'ws.gateway flag is off' });
    return {
      ready: true,
      upstream,
      depthLimit: depthLimit ?? null,
      markets: hub.knownMarkets,
      depth: hub.stats,
      l3: l3Hub?.stats ?? { connections: 0, code: null },
      trades: tradeHub.stats,
      privateConnections: privateHub.connections,
      private: privateHub.stats,
      dropCopyConnections: dropCopyHub?.connections ?? 0,
      dropCopy: dropCopyHub?.stats ?? {
        connections: 0,
        executions: 0,
        droppedFrames: 0,
        evictions: 0,
        bus: false,
        replayDurable: false as const,
      },
      tradesBus: tradesBus(),
      privateBus: privateBus(),
      privateAuthorityConfigured: options.privateAuthorityConfigured?.() ?? false,
      dropCopyBus: dropCopyBus(),
      depthTransport: DEPTH_TRANSPORT_POLL,
      l3Transport: DEPTH_TRANSPORT_POLL,
      tradesTransport: TRADES_TRANSPORT_PUSH,
      privateTransport: TRADES_TRANSPORT_PUSH,
      dropCopyTransport: TRADES_TRANSPORT_PUSH,
      pollMs,
    };
  });

  app.get('/policy', async () => ({
    ...describeGatewayPolicy(),
    perIp: options.perIpPolicy
      ? options.perIpPolicy()
      : { maxConnections: null, stormsBeforeBan: null, banSeconds: null, cap: 'unset', ban: 'unset' },
  }));

  app.get('/streams', async () => ({
    streams: streamInventory({ muxMounted: options.mux !== undefined }),
    timing: { heartbeatMs: options.timing?.heartbeatMs ?? null, muxIdleMs: options.timing?.muxIdleMs ?? null },
  }));

  async function sendNativeL3(
    marketId: string,
    req: { log: { error(obj: Record<string, unknown>, msg: string): void } },
    reply: FastifyReply,
  ) {
    try {
      if (!(await hub.ensureKnownMarket(marketId))) {
        return reply.code(404).send({ code: 'MarketNotFound', message: `"${marketId}" is not a listed market` });
      }
      if (typeof source.l3Queue !== 'function') {
        return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(DEPTH_L3_UNAVAILABLE));
      }
      if (!isPublishedDepthLimit(depthLimit)) {
        return reply.code(503).send({
          code: WS_DEPTH_LIMIT_UNSET,
          message: 'WS_DEPTH_LIMIT unpublished',
        });
      }
      const queue = await withWsSpan('ws.depth.l3', { marketId }, () => source.l3Queue!(marketId, depthLimit));
      const windowed = windowNativeL3Queue(queue, depthLimit);
      if (!nativeL3HasRestingDepth(windowed)) {
        return reply.code(404).send({ code: 'NoBook', message: `"${marketId}": matching holds no book` });
      }
      return reply.code(200).send({ ...windowed, type: 'snapshot', transport: DEPTH_TRANSPORT_POLL });
    } catch (err) {
      if (err instanceof DepthL3UnavailableError) {
        return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(DEPTH_L3_UNAVAILABLE));
      }
      if (err instanceof DepthNoBookError) {
        return reply.code(404).send({ code: 'NoBook', message: err.message });
      }
      const message = err instanceof DepthSourceError ? err.message : 'l3 unavailable';
      req.log.error({ err, marketId }, 'ws: native L3 snapshot failed');
      return reply.code(502).send({ code: DEPTH_ENGINE_UNAVAILABLE, message });
    }
  }

  app.get('/markets/:marketId/depth/l3', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');
    if (!enabled()) return reply.code(503).send({ code: 'Unavailable', message: 'ws.gateway flag is off' });
    const { marketId } = req.params as { marketId: string };
    if (!MARKET_ID.test(marketId)) {
      return reply.code(400).send({ code: 'BadRequest', message: 'market id must be 1-64 chars of [A-Za-z0-9._:-]' });
    }
    const feedRefuse = marketDataFeedRefuse(queryOf(req.url), { allowPublicSbeL2: true, allowNativeL3: true });
    if (feedRefuse) {
      return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(feedRefuse));
    }
    return sendNativeL3(marketId, req, reply);
  });

  app.get('/markets/:marketId/depth', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');

    if (!enabled()) return reply.code(503).send({ code: 'Unavailable', message: 'ws.gateway flag is off' });

    const query = queryOf(req.url);
    const feedRefuse = marketDataFeedRefuse(query, { allowPublicSbeL2: true, allowNativeL3: true });
    if (feedRefuse) {
      return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(feedRefuse));
    }
    if (isNativeL3Ask(query)) {
      const { marketId } = req.params as { marketId: string };
      if (!MARKET_ID.test(marketId)) {
        return reply.code(400).send({ code: 'BadRequest', message: 'market id must be 1-64 chars of [A-Za-z0-9._:-]' });
      }
      return sendNativeL3(marketId, req, reply);
    }
    const wantSbe = isPublicSbeL2Ask(query);
    if (wantSbe) {
      const entitlement = sbeL2EntitlementRefuse(query);
      if (entitlement) {
        return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(entitlement));
      }
    }

    const { marketId } = req.params as { marketId: string };
    if (!MARKET_ID.test(marketId)) {
      return reply.code(400).send({ code: 'BadRequest', message: 'market id must be 1-64 chars of [A-Za-z0-9._:-]' });
    }

    try {
      if (!(await hub.ensureKnownMarket(marketId))) {
        return reply.code(404).send({ code: 'MarketNotFound', message: `"${marketId}" is not a listed market` });
      }

      const trading = hub.matchingTrading(marketId);
      if (trading) {
        return reply.code(409).send({
          type: 'status',
          code: trading,
          marketId,
          message: `"${marketId}": matching is not taking submits`,
        });
      }

      const book = hub.bookFor(marketId);
      if (book) {
        const snap = toSnapshot(book);
        if (!snapshotHasRestingDepth(snap)) {
          return reply.code(404).send({ code: 'NoBook', message: `"${marketId}": matching holds no book` });
        }
        if (!isPublishedDepthLimit(depthLimit)) {
          return reply.code(503).send({
            code: WS_DEPTH_LIMIT_UNSET,
            message: 'WS_DEPTH_LIMIT unpublished',
          });
        }
        const windowed = windowDepthSnapshot(snap, depthLimit);
        if (snapshotIsCrossed(windowed)) {
          return reply.code(404).send({ code: 'NoBook', message: `"${marketId}": crossed book withheld` });
        }
        if (wantSbe) return sendL2Sbe(reply, sbe, windowed);
        return reply.code(200).send(windowed);
      }

      if (hub.isEngineUnavailable(marketId)) {
        return reply.code(502).send({
          code: DEPTH_ENGINE_UNAVAILABLE,
          message: `"${marketId}": matching engine unavailable`,
        });
      }

      if (!isPublishedDepthLimit(depthLimit)) {
        return reply.code(503).send({
          code: WS_DEPTH_LIMIT_UNSET,
          message: 'WS_DEPTH_LIMIT unpublished',
        });
      }
      const snapshot = await withWsSpan('ws.depth.snapshot', { marketId }, () => source.snapshot(marketId, depthLimit));
      const liveTrading = source.trading?.(marketId) ?? null;
      if (liveTrading) {
        hub.noteMatchingTrading(marketId, liveTrading);
        return reply.code(409).send({
          type: 'status',
          code: liveTrading,
          marketId,
          message: `"${marketId}": matching is not taking submits`,
        });
      }
      if (!snapshotHasRestingDepth(snapshot)) {
        return reply.code(404).send({ code: 'NoBook', message: `"${marketId}": matching holds no book` });
      }
      const windowed = windowDepthSnapshot(snapshot, depthLimit);
      if (snapshotIsCrossed(windowed)) {
        return reply.code(404).send({ code: 'NoBook', message: `"${marketId}": crossed book withheld` });
      }
      if (wantSbe) return sendL2Sbe(reply, sbe, windowed);
      return reply.code(200).send(windowed);
    } catch (err) {
      if (err instanceof DepthNoBookError) {
        return reply.code(404).send({ code: 'NoBook', message: err.message });
      }
      const message = err instanceof DepthSourceError ? err.message : 'depth unavailable';
      req.log.error({ err, marketId }, 'ws: snapshot failed');
      return reply.code(502).send({ code: DEPTH_ENGINE_UNAVAILABLE, message });
    }
  });

  app.get('/markets/:marketId/trades', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');

    if (!enabled()) return reply.code(503).send({ code: 'Unavailable', message: 'ws.gateway flag is off' });

    const feedRefuse = marketDataFeedRefuse(queryOf(req.url));
    if (feedRefuse) {
      return reply.code(MARKET_DATA_FEED_REFUSE_HTTP).send(marketDataFeedRefusePayload(feedRefuse));
    }

    const { marketId } = req.params as { marketId: string };
    if (!MARKET_ID.test(marketId)) {
      return reply.code(400).send({ code: 'BadRequest', message: 'market id must be 1-64 chars of [A-Za-z0-9._:-]' });
    }

    try {
      if (!(await hub.ensureKnownMarket(marketId))) {
        return reply.code(404).send({ code: 'MarketNotFound', message: `"${marketId}" is not a listed market` });
      }

      if (!isPublishedTradeRecentLimit(tradeHub.recentLimit)) {
        return reply.code(503).send({
          code: WS_TRADE_RECENT_LIMIT_UNSET,
          message: 'WS_TRADE_RECENT_LIMIT unpublished',
        });
      }

      const trades = tradeHub.recentFor(marketId);
      if (trades.length === 0) {
        return reply.code(404).send({ code: 'NoTape', message: `"${marketId}": matching holds no prints` });
      }
      return reply.code(200).send({ marketId, trades });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'trades unavailable';
      req.log.error({ err, marketId }, 'ws: trades snapshot failed');
      return reply.code(502).send({ code: 'UpstreamUnavailable', message });
    }
  });

  app.get('/markets/:marketId/orders', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');

    if (!enabled()) return reply.code(503).send({ code: 'Unavailable', message: 'ws.gateway flag is off' });

    const { marketId } = req.params as { marketId: string };
    if (!MARKET_ID.test(marketId)) {
      return reply.code(400).send({ code: 'BadRequest', message: 'market id must be 1-64 chars of [A-Za-z0-9._:-]' });
    }

    try {
      if (!(await hub.ensureKnownMarket(marketId))) {
        return reply.code(404).send({ code: 'MarketNotFound', message: `"${marketId}" is not a listed market` });
      }
      return reply.code(404).send({ code: 'NoBlotter', message: `"${marketId}": no public orders blotter` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'orders unavailable';
      req.log.error({ err, marketId }, 'ws: orders snapshot failed');
      return reply.code(502).send({ code: 'UpstreamUnavailable', message });
    }
  });

  app.get('/markets/:marketId/positions', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');

    if (!enabled()) return reply.code(503).send({ code: 'Unavailable', message: 'ws.gateway flag is off' });

    const { marketId } = req.params as { marketId: string };
    if (!MARKET_ID.test(marketId)) {
      return reply.code(400).send({ code: 'BadRequest', message: 'market id must be 1-64 chars of [A-Za-z0-9._:-]' });
    }

    try {
      if (!(await hub.ensureKnownMarket(marketId))) {
        return reply.code(404).send({ code: 'MarketNotFound', message: `"${marketId}" is not a listed market` });
      }
      return reply.code(404).send({ code: 'NoPositions', message: `"${marketId}": no public positions blotter` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'positions unavailable';
      req.log.error({ err, marketId }, 'ws: positions snapshot failed');
      return reply.code(502).send({ code: 'UpstreamUnavailable', message });
    }
  });

  app.get('/markets', async (_req, reply) => {
    reply.header('access-control-allow-origin', '*');
    return reply.code(200).send({ markets: hub.knownMarkets });
  });
}
