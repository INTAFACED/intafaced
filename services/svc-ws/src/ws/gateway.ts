import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { PUBLIC_WS_DEFLATE_OPTIONS } from '../compression.js';
import { resolveWsCopy } from '../copy.js';
import { CLOSE_GOING_AWAY, type DepthHub, type DepthSink, type HubLogger } from '../depth/hub.js';
import { DROP_COPY_STREAM_PATH } from '../drop-copy/gateway.js';
import { marketDataFeedRefuse, writeMarketDataFeedRefuse } from '../gateway-policy.js';
import type { MuxGateway } from '../mux/gateway.js';
import { PER_IP_CAP_UNSET, type PerIpAdmission } from '../per-ip.js';
import { publicCallerIp } from '../private/caller-ip.js';
import { PRIVATE_STREAM_PATH } from '../private/gateway.js';
import type { TradeHub } from '../trade/hub.js';

const MARKET_ID = /^[A-Za-z0-9._:-]{1,64}$/;

export const STREAM_PATH = '/stream';

export const STREAM_CHANNELS = ['depth', 'trades'] as const;
export type StreamChannel = (typeof STREAM_CHANNELS)[number];

export interface WebSocketGatewayOptions {
  readonly server: Server;
  readonly hub: DepthHub;
  readonly tradeHub: TradeHub;
  readonly heartbeatMs: number;
  readonly log: HubLogger;
  readonly enabled: () => boolean;
  readonly mux?: MuxGateway;
  readonly admitNewConnection?: () => boolean;
  readonly admitAddress?: (address: string | null) => PerIpAdmission;
  readonly trustedProxies?: readonly string[];
  readonly compression?: boolean;
}

export interface WebSocketGateway {
  readonly connections: number;
  close(reason: string): Promise<void>;
}

/** External: RFC 6455 caps a close reason at 123 bytes; a longer one throws. Catalog keys resolve first. */
function closeReason(reason: string): string {
  const copy = resolveWsCopy(reason);
  return copy.length <= 120 ? copy : `${copy.slice(0, 117)}...`;
}

function sinkFor(socket: WebSocket): DepthSink {
  return {
    get bufferedBytes() {
      return socket.bufferedAmount;
    },
    send(frame: string) {
      socket.send(frame);
    },
    close(code: number, reason: string) {
      socket.close(code, closeReason(reason));
    },
  };
}

function refuseTyped(socket: Duplex, status: number, message: string, code: string): void {
  const body = JSON.stringify({ code, message: resolveWsCopy(code) });
  socket.end(
    `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
}

function reject(socket: Duplex, status: number, message: string): void {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function parseChannel(raw: string | null): StreamChannel | null {
  if (raw === null || raw === '') return 'depth';
  return (STREAM_CHANNELS as readonly string[]).includes(raw) ? (raw as StreamChannel) : null;
}

export function createWebSocketGateway(options: WebSocketGatewayOptions): WebSocketGateway {
  const {
    server,
    hub,
    tradeHub,
    heartbeatMs,
    log,
    enabled,
    mux,
    admitNewConnection,
    admitAddress,
    trustedProxies = [],
    compression = true,
  } = options;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: compression === false ? false : PUBLIC_WS_DEFLATE_OPTIONS,
  });

  const alive = new WeakSet<WebSocket>();

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://gateway.invalid');
    } catch (err) {
      log.warn({ err: String(err) }, 'ws: unreadable upgrade URL');
      return reject(socket, 400, 'Bad Request');
    }
    if (url.pathname === PRIVATE_STREAM_PATH) return;
    if (url.pathname === DROP_COPY_STREAM_PATH) return;
    if (url.pathname !== STREAM_PATH) return reject(socket, 404, 'Not Found');

    if (!enabled()) return reject(socket, 503, 'Service Unavailable');

    if (admitAddress) {
      const admission = admitAddress(publicCallerIp(request, trustedProxies));
      if (!admission.ok) {
        return admission.code === PER_IP_CAP_UNSET
          ? refuseTyped(socket, 503, 'Service Unavailable', admission.code)
          : refuseTyped(socket, 429, 'Too Many Requests', admission.code);
      }
      socket.once('close', admission.release);
    }

    if (mux && !url.searchParams.has('market')) {
      if (admitNewConnection && !admitNewConnection()) return reject(socket, 429, 'Too Many Requests');
      return mux.upgrade(request, socket, head, url);
    }

    const marketId = url.searchParams.get('market');
    if (!marketId || !MARKET_ID.test(marketId)) return reject(socket, 400, 'Bad Request');

    const feedRefuse = marketDataFeedRefuse(url.searchParams);
    if (feedRefuse) return writeMarketDataFeedRefuse(socket, feedRefuse);

    if (admitNewConnection && !admitNewConnection()) return reject(socket, 429, 'Too Many Requests');

    const channel = parseChannel(url.searchParams.get('channel'));
    if (channel === null) return reject(socket, 400, 'Bad Request');
    const sinceRaw = url.searchParams.get('since');
    const since = sinceRaw === null ? null : /^(0|[1-9][0-9]{0,15})$/.test(sinceRaw) ? Number(sinceRaw) : NaN;
    if (since !== null && (!Number.isSafeInteger(since) || channel !== 'depth')) return reject(socket, 400, 'Bad Request');

    wss.handleUpgrade(request, socket, head, (ws) => {
      const detach = channel === 'trades' ? tradeHub.attach(marketId, sinkFor(ws)) : hub.attach(marketId, sinkFor(ws), { since });
      if (!detach) {
        try {
          ws.terminate();
        } catch {}
        return;
      }

      alive.add(ws);
      syncHeartbeat();
      ws.on('pong', () => alive.add(ws));
      ws.on('message', () => undefined);
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        detach();
        syncHeartbeat();
      });
    });
  };

  server.on('upgrade', onUpgrade);

  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const syncHeartbeat = () => {
    if (wss.clients.size > 0) {
      if (heartbeat) return;
      heartbeat = setInterval(() => {
        if (wss.clients.size === 0) {
          syncHeartbeat();
          return;
        }
        for (const ws of wss.clients) {
          if (!alive.has(ws)) {
            ws.terminate();
            continue;
          }
          alive.delete(ws);
          try {
            ws.ping();
          } catch {
            ws.terminate();
          }
        }
      }, heartbeatMs);
      heartbeat.unref?.();
    } else if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  return {
    get connections() {
      return wss.clients.size;
    },
    async close(reason: string) {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      server.off('upgrade', onUpgrade);
      const copy = resolveWsCopy(reason);
      hub.closeAll(CLOSE_GOING_AWAY, copy);
      tradeHub.closeAll(CLOSE_GOING_AWAY, copy);
      await mux?.close(copy);
      for (const ws of wss.clients) ws.close(CLOSE_GOING_AWAY, closeReason(copy));
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      log.info({ reason: copy }, 'ws: gateway closed');
    },
  };
}
