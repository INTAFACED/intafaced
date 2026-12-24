import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { PUBLIC_WS_DEFLATE_OPTIONS } from '../compression.js';
import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_GOING_AWAY, CLOSE_POLICY, CLOSE_TRY_LATER, type HubLogger } from '../depth/hub.js';
import { marketDataFeedRefuse, writeMarketDataFeedRefuse } from '../gateway-policy.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { requireMuxIdleMs } from './idle.js';
import { MUX_MAX_PAYLOAD_BYTES } from './protocol.js';
import { MuxSession, type MuxSessionDeps, type MuxSocket } from './session.js';

export interface MuxGatewayOptions {
  readonly session: MuxSessionDeps;
  readonly maxConnections: number | undefined;
  readonly heartbeatMs: number;
  readonly log: HubLogger;
  readonly compression?: boolean;
}

export interface MuxGateway {
  readonly connections: number;
  readonly maxConnections: number | undefined;
  readonly subscriptions: number;
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void;
  sweepIdle(now: number): void;
  close(reason: string): Promise<void>;
}

function closeReason(reason: string): string {
  const copy = resolveWsCopy(reason);
  return copy.length <= 120 ? copy : `${copy.slice(0, 117)}...`;
}

function adapt(ws: WebSocket): MuxSocket {
  return {
    get bufferedBytes() {
      return ws.bufferedAmount;
    },
    send(frame: string) {
      ws.send(frame);
    },
    close(code: number, reason: string) {
      try {
        ws.close(code, closeReason(reason));
      } catch {
        ws.terminate();
      }
    },
  };
}

export function createMuxGateway(options: MuxGatewayOptions): MuxGateway {
  const idleMs = requireMuxIdleMs(options.session.idleMs);
  const { session: sessionDeps, heartbeatMs, log } = options;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MUX_MAX_PAYLOAD_BYTES,
    perMessageDeflate: options.compression === false ? false : PUBLIC_WS_DEFLATE_OPTIONS,
  });

  const sessions = new Set<MuxSession>();
  const alive = new WeakSet<WebSocket>();
  let closed = false;

  const sweepIdle = (now: number): void => {
    for (const session of [...sessions]) if (session.idleExpired(now)) session.closeIdle();
  };
  const idleSweepMs = Math.max(250, Math.floor(idleMs / 4));
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let idleSweep: ReturnType<typeof setInterval> | null = null;
  const syncTimers = () => {
    if (!closed && (sessions.size > 0 || wss.clients.size > 0)) {
      if (!heartbeat) {
        heartbeat = setInterval(() => {
          if (sessions.size === 0 && wss.clients.size === 0) {
            syncTimers();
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
      }
      if (!idleSweep) {
        idleSweep = setInterval(() => {
          if (sessions.size === 0) {
            syncTimers();
            return;
          }
          sweepIdle(Date.now());
        }, idleSweepMs);
        idleSweep.unref?.();
      }
      return;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    if (idleSweep) {
      clearInterval(idleSweep);
      idleSweep = null;
    }
  };

  return {
    get connections() {
      return sessions.size;
    },
    get maxConnections() {
      return options.maxConnections;
    },
    get subscriptions() {
      let total = 0;
      for (const session of sessions) total += session.subscriptions;
      return total;
    },

    sweepIdle,

    upgrade(request, socket, head, url) {
      if (closed) {
        socket.destroy();
        return;
      }
      const feedRefuse = marketDataFeedRefuse(url.searchParams);
      if (feedRefuse) return writeMarketDataFeedRefuse(socket, feedRefuse);

      wss.handleUpgrade(request, socket, head, (ws) => {
        if (closed) {
          ws.terminate();
          return;
        }
        const ceiling = options.maxConnections;
        const refuseWith = (code: number, reason: string) => {
          try {
            ws.close(code, closeReason(reason));
          } catch {
            ws.terminate();
          }
        };
        if (!isPublishedConnectionCeiling(ceiling)) {
          refuseWith(CLOSE_POLICY, resolveWsCopy(WS_COPY.maxConnectionsUnset));
          return;
        }
        if (sessions.size >= ceiling) {
          refuseWith(CLOSE_TRY_LATER, resolveWsCopy(WS_COPY.atCapacity));
          return;
        }

        const session = new MuxSession(adapt(ws), sessionDeps);
        if (!session.start()) {
          return;
        }
        sessions.add(session);
        alive.add(ws);
        syncTimers();
        ws.on('pong', () => alive.add(ws));
        ws.on('message', (data, isBinary) => {
          if (isBinary) session.onBinary();
          else session.onMessage(data.toString());
        });
        ws.on('error', () => ws.terminate());
        ws.on('close', () => {
          session.onClose();
          sessions.delete(session);
          syncTimers();
        });
      });
    },

    async close(reason: string) {
      closed = true;
      syncTimers();
      const copy = resolveWsCopy(reason);
      for (const session of [...sessions]) session.close(CLOSE_GOING_AWAY, copy);
      for (const ws of wss.clients) ws.close(CLOSE_GOING_AWAY, closeReason(copy));
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      log.info({ reason: copy }, 'ws: mux gateway closed');
    },
  };
}
