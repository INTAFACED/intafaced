import type { PerIpPolicyView } from './per-ip.js';
import type { FastifyInstance } from 'fastify';
import { registerHttpCompression } from './compression.js';
import { type DepthHub } from './depth/hub.js';
import type { TradeHub } from './trade/hub.js';
import type { CandleHub } from './mux/candle-hub.js';
import type { MuxGateway } from './mux/gateway.js';
import type { TickerHub } from './mux/ticker-hub.js';
import type { DropCopyHub } from './drop-copy/hub.js';
import type { PrivateOrderHub } from './private/hub.js';
import { streamInventory } from './stream-inventory.js';
import { DEPTH_TRANSPORT_POLL, TRADES_TRANSPORT_PUSH, describeGatewayPolicy } from './gateway-policy.js';

const MARKET_ID = /^[A-Za-z0-9._:-]{1,64}$/;

function queryOf(url: string | undefined): URLSearchParams {
  const q = (url ?? '').indexOf('?');
  return q === -1 ? new URLSearchParams() : new URLSearchParams(url!.slice(q + 1));
}

export interface RouteOptions {
  readonly hub: DepthHub;
  readonly tradeHub: TradeHub;
  readonly privateHub: PrivateOrderHub;
  readonly dropCopyHub?: DropCopyHub;
  readonly depthLimit: number | undefined;
  readonly serviceName: string;
  readonly upstream: string;
  readonly enabled: () => boolean;
  readonly tradesBus: () => boolean;
  readonly privateBus: () => boolean;
  readonly privateAuthorityConfigured?: () => boolean;
  readonly dropCopyBus?: () => boolean;
  readonly pollMs?: number;
  readonly mux?: { readonly gateway: MuxGateway; readonly tickerHub: TickerHub; readonly candleHub: CandleHub };
  readonly timing?: { readonly heartbeatMs: number; readonly muxIdleMs: number | undefined };
  readonly perIpPolicy?: () => PerIpPolicyView;
  readonly compression?: () => boolean;
}

export function registerRoutes(app: FastifyInstance, options: RouteOptions): void {
  const {
    hub,
    tradeHub,
    privateHub,
    dropCopyHub,
    depthLimit,
    serviceName,
    upstream,
    enabled,
    tradesBus,
    privateBus,
    dropCopyBus = () => false,
    pollMs = 250,
    mux,
    compression = () => true,
  } = options;

  registerHttpCompression(app, compression);

  app.get('/health', async () => ({
    ok: true,
    service: serviceName,
    enabled: enabled(),
    connections: hub.connections + tradeHub.connections + privateHub.connections + (dropCopyHub?.connections ?? 0),
    depthConnections: hub.connections,
    tradeConnections: tradeHub.connections,
    privateConnections: privateHub.connections,
    dropCopyConnections: dropCopyHub?.connections ?? 0,
    tradesBus: tradesBus(),
    privateBus: privateBus(),
    privateAuthorityConfigured: options.privateAuthorityConfigured?.() ?? false,
    dropCopyBus: dropCopyBus(),
    depthTransport: DEPTH_TRANSPORT_POLL,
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
}
