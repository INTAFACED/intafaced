import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { sbeCodec, type SbeCodec } from '@intafaced/sbe-codec';
import { PUBLIC_WS_DEFLATE_OPTIONS } from '../compression.js';
import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_GOING_AWAY, CLOSE_POLICY, CLOSE_TRY_LATER, type DepthHub, type DepthSink, type HubLogger } from '../depth/hub.js';
import type { NativeL3Hub, NativeL3Probe } from '../depth/l3-hub.js';
import { DROP_COPY_STREAM_PATH } from '../drop-copy/gateway.js';
import {
  DEPTH_L3_UNAVAILABLE,
  DEPTH_SBE_UNAVAILABLE,
  isNativeL3Ask,
  isPublicSbeL2Ask,
  marketDataFeedRefuse,
  sbeL2EntitlementRefuse,
  writeMarketDataFeedRefuse,
} from '../gateway-policy.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import type { MuxGateway } from '../mux/gateway.js';
import { PER_IP_CAP_UNSET, type PerIpAdmission } from '../per-ip.js';
import { publicCallerIp } from '../private/caller-ip.js';
import { PRIVATE_STREAM_PATH } from '../private/gateway.js';
import { encodeL2JsonFrame } from '../sbe-l2-tape.js';
import type { SbeConsumerHandle, SbeConsumers } from '../sbe-consumers.js';
import type { TradeHub } from '../trade/hub.js';

const MARKET_ID = /^[A-Za-z0-9._:-]{1,64}$/;

const NATIVE_L3_PROBE_EXPIRED = Symbol('native-l3-probe-expired');

function nativeL3ProbeBoundMs(configured: number | undefined, heartbeatMs: number): number {
  if (typeof configured === 'number' && Number.isInteger(configured) && configured >= 1) return configured;
  return heartbeatMs;
}

function probeWithinBound(probe: Promise<NativeL3Probe>, boundMs: number): Promise<NativeL3Probe | typeof NATIVE_L3_PROBE_EXPIRED> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<typeof NATIVE_L3_PROBE_EXPIRED>((resolve) => {
    timer = setTimeout(() => resolve(NATIVE_L3_PROBE_EXPIRED), boundMs);
    timer.unref?.();
  });
  const finished = probe.finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
  void finished.catch(() => undefined);
  return Promise.race([finished, expired]);
}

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
  readonly sbe?: SbeCodec;
  readonly l3Hub?: NativeL3Hub;
  readonly l3ProbeBoundMs?: number;
  readonly mux?: MuxGateway;
  readonly admitNewConnection?: () => boolean;
  readonly admitAddress?: (address: string | null) => PerIpAdmission;
  readonly trustedProxies?: readonly string[];
  readonly sbeConsumers?: SbeConsumers;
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

function sbeSink(socket: WebSocket, codec: SbeCodec, consumer?: SbeConsumerHandle): DepthSink {
  return {
    get bufferedBytes() {
      return socket.bufferedAmount;
    },
    send(frame: string) {
      const encoded = encodeL2JsonFrame(codec, frame);
      if (!encoded.ok) {
        try {
          socket.close(CLOSE_POLICY, closeReason(encoded.reason));
        } catch {
          socket.terminate();
        }
        return;
      }
      if (encoded.skip) return;
      for (const payload of encoded.payloads) {
        socket.send(Buffer.from(payload), { compress: false });
      }
      consumer?.sent(encoded.sequence);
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
    sbe = sbeCodec,
    l3Hub,
    l3ProbeBoundMs,
    mux,
    admitNewConnection,
    admitAddress,
    trustedProxies = [],
    sbeConsumers,
    compression = true,
  } = options;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: compression === false ? false : PUBLIC_WS_DEFLATE_OPTIONS,
  });

  const alive = new WeakSet<WebSocket>();
  let closed = false;
  let l3ProbesInFlight = 0;

  const dropRaw = (socket: Duplex): void => {
    try {
      socket.destroy();
    } catch {}
  };

  const refuseNativeL3AtCapacity = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (closed) {
      dropRaw(socket);
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      if (closed) {
        try {
          ws.terminate();
        } catch {}
        return;
      }
      try {
        sinkFor(ws).close(CLOSE_TRY_LATER, resolveWsCopy(WS_COPY.atCapacity));
      } catch {
        try {
          ws.terminate();
        } catch {}
      }
    });
  };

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

    const feedRefuse = marketDataFeedRefuse(url.searchParams, { allowPublicSbeL2: true, allowNativeL3: true });
    if (feedRefuse) return writeMarketDataFeedRefuse(socket, feedRefuse);

    if (admitNewConnection && !admitNewConnection()) return reject(socket, 429, 'Too Many Requests');

    if (isNativeL3Ask(url.searchParams)) {
      if (!l3Hub) return writeMarketDataFeedRefuse(socket, DEPTH_L3_UNAVAILABLE);
      const nativeL3 = l3Hub;
      void (async () => {
        let counted = false;
        try {
          const ceiling = nativeL3.maxConnections;
          if (isPublishedConnectionCeiling(ceiling) && nativeL3.connections + l3ProbesInFlight >= ceiling) {
            refuseNativeL3AtCapacity(request, socket, head);
            return;
          }
          if (isPublishedConnectionCeiling(ceiling)) {
            l3ProbesInFlight += 1;
            counted = true;
          }
          const probe = await probeWithinBound(nativeL3.probe(marketId), nativeL3ProbeBoundMs(l3ProbeBoundMs, heartbeatMs));
          if (closed || probe === NATIVE_L3_PROBE_EXPIRED) {
            dropRaw(socket);
            return;
          }
          if (probe === 'unavailable') return writeMarketDataFeedRefuse(socket, DEPTH_L3_UNAVAILABLE);
          wss.handleUpgrade(request, socket, head, (ws) => {
            if (closed) {
              try {
                ws.terminate();
              } catch {}
              return;
            }
            const detach = nativeL3.attach(marketId, sinkFor(ws));
            if (!detach) {
              try {
                ws.terminate();
              } catch {}
              return;
            }
            alive.add(ws);
            ws.on('pong', () => alive.add(ws));
            ws.on('message', () => undefined);
            ws.on('error', () => ws.terminate());
            ws.on('close', detach);
          });
        } finally {
          if (counted) l3ProbesInFlight -= 1;
        }
      })().catch((err: unknown) => {
        log.warn({ err: String(err), marketId }, 'ws: native L3 upgrade failed');
        try {
          writeMarketDataFeedRefuse(socket, DEPTH_L3_UNAVAILABLE);
        } catch {
          socket.destroy();
        }
      });
      return;
    }

    if (isPublicSbeL2Ask(url.searchParams)) {
      const entitlement = sbeL2EntitlementRefuse(url.searchParams);
      if (entitlement) return writeMarketDataFeedRefuse(socket, entitlement);
      if (!sbe.linked) return writeMarketDataFeedRefuse(socket, DEPTH_SBE_UNAVAILABLE);

      wss.handleUpgrade(request, socket, head, (ws) => {
        const consumer = sbeConsumers?.add(marketId);
        const detach = hub.attach(marketId, sbeSink(ws, sbe, consumer));
        if (!detach) {
          consumer?.remove();
          try {
            ws.terminate();
          } catch {}
          return;
        }
        alive.add(ws);
        ws.on('pong', () => alive.add(ws));
        ws.on('message', () => undefined);
        ws.on('error', () => ws.terminate());
        ws.on('close', () => {
          consumer?.remove();
          detach();
        });
      });
      return;
    }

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
      ws.on('pong', () => alive.add(ws));
      ws.on('message', () => undefined);
      ws.on('error', () => ws.terminate());
      ws.on('close', detach);
    });
  };

  server.on('upgrade', onUpgrade);

  const heartbeat = setInterval(() => {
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

  return {
    get connections() {
      return wss.clients.size;
    },
    async close(reason: string) {
      closed = true;
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      const copy = resolveWsCopy(reason);
      hub.closeAll(CLOSE_GOING_AWAY, copy);
      tradeHub.closeAll(CLOSE_GOING_AWAY, copy);
      l3Hub?.closeAll(CLOSE_GOING_AWAY, copy);
      await mux?.close(copy);
      for (const ws of wss.clients) ws.close(CLOSE_GOING_AWAY, closeReason(copy));
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      log.info({ reason: copy }, 'ws: gateway closed');
    },
  };
}
