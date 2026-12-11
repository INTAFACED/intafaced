import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { AuthError, verifyAccessToken, type Principal, type TokenConfig } from '@intafaced/auth';
import { streamTokenAudience } from '@intafaced/contracts/stream-token';
import type { CurrentAuthorityInput } from '@intafaced/contracts';
import type { CurrentAuthorityPort } from './authority.js';
import { PrivateAuthorityLease } from './authority-lease.js';
import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_GOING_AWAY, type DepthSink, type HubLogger } from '../depth/hub.js';
import { marketDataFeedRefuse, writeMarketDataFeedRefuse } from '../gateway-policy.js';
import { type PrivateOrderHub, type PrivateStreamChannel } from './hub.js';
import { EMPTY_PRIVATE_BOOK, type PrivateBookPort } from './book.js';
import { CodController, type CodLeaseRange, type TradeCancelPort } from './cod.js';
import { assertLiveCredential, type LiveCredentialPort } from './live-credential.js';
import { publicCallerIp } from './caller-ip.js';
import { requestOriginFromUpgrade } from './key-origin.js';
import { foreignUpgradeOrigin } from '../customer-origin.js';
import { requestAccountIdFromUpgrade } from './key-account.js';
import { handlePositionsSubscribeText, type PositionsSeed, type PositionsStream } from './positions-stream.js';

export const PRIVATE_STREAM_PATH = '/private/stream';

export const POSITIONS_SNAPSHOT_UNAVAILABLE = 'positions.snapshot_unavailable' as const;

export const CLOSE_UNAUTHORIZED = 4003;

export const TOKEN_EXPIRED_CODE = 'ws.token_expired' as const;

const EXPIRED_CLOSE_GRACE_MS = 1_000;

export const PRIVATE_CHANNEL_NOT_OPEN = 'ws.private_channel_not_open' as const;
export const PRIVATE_SUBSCRIBE_CHANNELS_REQUIRED = 'ws.subscribe_channels_required' as const;

export function privateSubscribeReply(
  text: string,
  open: readonly PrivateStreamChannel[],
  times: { readonly receivedAt: number; readonly sentAt: number },
): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const rec = body as Record<string, unknown>;
  if (rec.op !== 'subscribe' || !Array.isArray(rec.channels)) return null;
  const id =
    (typeof rec.id === 'string' && rec.id.length <= 128) || (typeof rec.id === 'number' && Number.isSafeInteger(rec.id)) ? rec.id : null;
  const named = rec.channels.map((entry) =>
    entry !== null && typeof entry === 'object' && typeof (entry as { ch?: unknown }).ch === 'string' ? (entry as { ch: string }).ch : null,
  );
  if (named.length === 0) {
    return JSON.stringify({ op: 'error', for: 'subscribe', id, code: PRIVATE_SUBSCRIBE_CHANNELS_REQUIRED });
  }
  const notOpen = named.filter((ch) => ch === null || !(open as readonly string[]).includes(ch));
  if (notOpen.length > 0) {
    return JSON.stringify({ op: 'error', for: 'subscribe', id, code: PRIVATE_CHANNEL_NOT_OPEN, open: [...open] });
  }
  return JSON.stringify({
    op: 'ack',
    for: 'subscribe',
    id,
    channels: named.map((ch) => ({ ch })),
    receivedAt: times.receivedAt,
    sentAt: times.sentAt,
  });
}

const MAX_TIMEOUT_MS = 2_147_483_647;

export const PRIVATE_CHANNELS: readonly PrivateStreamChannel[] = ['orders', 'fills', 'positions', 'balances'];
const PRIVATE_DEFAULT_CHANNELS: readonly PrivateStreamChannel[] = ['orders', 'fills', 'positions'];

export function redactAccessTokenQuery(requestTarget: string): string {
  const q = requestTarget.indexOf('?');
  if (q === -1 || !requestTarget.includes('access_token=')) return requestTarget;
  let parsed: URL;
  try {
    parsed = new URL(requestTarget, 'http://gateway.invalid');
  } catch {
    return requestTarget.slice(0, q);
  }
  if (!parsed.searchParams.has('access_token')) return requestTarget;
  parsed.searchParams.delete('access_token');
  const search = parsed.searchParams.toString();
  return search ? `${parsed.pathname}?${search}` : parsed.pathname;
}

export function parsePrivateChannel(raw: string | null): PrivateStreamChannel | 'all' | null {
  if (raw === null || raw === '') return 'all';
  return (PRIVATE_CHANNELS as readonly string[]).includes(raw) ? (raw as PrivateStreamChannel) : null;
}

export interface PrivateWebSocketGatewayOptions {
  readonly server: Server;
  readonly hub: PrivateOrderHub;
  readonly heartbeatMs: number;
  readonly log: HubLogger;
  readonly enabled: () => boolean;
  readonly tokens: TokenConfig | null;
  readonly busAttached?: () => boolean;
  readonly book?: PrivateBookPort;
  readonly codRange?: CodLeaseRange | null;
  readonly tradeCancel?: TradeCancelPort | null;
  readonly now?: () => number;
  readonly scheduleCod?: (fn: () => void, delayMs: number) => () => void;
  readonly liveCredential?: LiveCredentialPort | null;
  readonly authority?: CurrentAuthorityPort | null;
  readonly positions?: PositionsStream | null;
  readonly customerOrigins?: readonly string[];
  readonly trustedProxies?: readonly string[];
}

export interface PrivateWebSocketGateway {
  readonly connections: number;
  readonly armedCount: number;
  close(reason: string): Promise<void>;
}

function closeReason(reason: string): string {
  const copy = resolveWsCopy(reason);
  return copy.length <= 120 ? copy : `${copy.slice(0, 117)}...`;
}

function closeUnauthorized(socket: WebSocket): void {
  try {
    if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
      socket.close(CLOSE_UNAUTHORIZED, closeReason(WS_COPY.tokenExpired));
    }
  } catch {
    try {
      socket.terminate();
    } catch {
    }
  }
}

function closeExpired(socket: WebSocket): void {
  if (socket.readyState === socket.OPEN) {
    try {
      socket.send(JSON.stringify({ type: 'error', code: TOKEN_EXPIRED_CODE }));
    } catch {
    }
  }
  closeUnauthorized(socket);
  const cut = setTimeout(() => {
    try {
      socket.terminate();
    } catch {
    }
  }, EXPIRED_CLOSE_GRACE_MS);
  cut.unref?.();
}

const isTokenExpired = (err: unknown): boolean => err instanceof AuthError && err.code === 'token.expired';

export async function verifyStreamSeatToken(raw: string, tokens: TokenConfig): Promise<{ principal: Principal; stream: boolean }> {
  try {
    return { principal: await verifyAccessToken(raw, tokens), stream: false };
  } catch (err) {
    if (isTokenExpired(err)) throw err;
    try {
      return { principal: await verifyAccessToken(raw, { ...tokens, audience: streamTokenAudience(tokens.audience) }), stream: true };
    } catch (streamErr) {
      throw isTokenExpired(streamErr) ? streamErr : err;
    }
  }
}

type PrivateSeat = {
  lease: PrivateAuthorityLease;
  token: string;
  stream: boolean;
  expiresAtMs: number;
  userId: string;
  hasWrite: boolean;
  sessionId: string;
  scopes: string[];
  apiKeyId?: string;
  callerIp: string | null;
  requestOrigin: string | null;
  accountId?: string;
};

function liveCredentialInput(seat: PrivateSeat) {
  return {
    userId: seat.userId,
    sessionId: seat.sessionId,
    apiKeyId: seat.apiKeyId,
    callerIp: seat.callerIp,
    requestOrigin: seat.requestOrigin,
    accountId: seat.accountId,
    ...(seat.stream ? { signedMint: true } : {}),
  };
}

export function sinkFor(
  socket: WebSocket,
  seat: { readonly expiresAtMs: number; readonly lease: Pick<PrivateAuthorityLease, 'isCurrent'> },
  live?: { assert: () => Promise<void>; onDead: () => void },
): DepthSink {
  const pending: string[] = [];
  let pumping = false;
  let dead = false;
  let pendingBytes = 0;

  const discard = (): void => {
    dead = true;
    pending.length = 0;
    pendingBytes = 0;
    pumping = false;
  };

  const latch = (): void => {
    if (dead || !live) return;
    discard();
    live.onDead();
    closeUnauthorized(socket);
  };

  const step = (): void => {
    if (!seat.lease.isCurrent() || socket.readyState !== socket.OPEN) {
      discard();
      return;
    }
    if (dead || !live || pending.length === 0) {
      pumping = false;
      return;
    }
    const frame = pending.shift();
    if (frame === undefined) {
      pumping = false;
      return;
    }
    let asserted: Promise<void>;
    try {
      asserted = live.assert();
    } catch {
      latch();
      return;
    }
    void Promise.resolve(asserted).then(
      () => {
        if (!dead && socket.readyState === socket.OPEN && seat.lease.isCurrent()) {
          pendingBytes -= Buffer.byteLength(frame);
          socket.send(frame);
        }
        step();
      },
      () => {
        latch();
      },
    );
  };

  return {
    get bufferedBytes() {
      return socket.bufferedAmount + pendingBytes;
    },
    send(frame: string) {
      if (!seat.lease.isCurrent()) {
        closeUnauthorized(socket);
        return;
      }
      if (!live) {
        socket.send(frame);
        return;
      }
      if (dead) return;
      pending.push(frame);
      pendingBytes += Buffer.byteLength(frame);
      if (pumping) return;
      pumping = true;
      step();
    },
    close(code: number, reason: string) {
      discard();
      socket.close(code, closeReason(reason));
    },
  };
}

function reject(socket: Duplex, status: number, message: string, code?: string): void {
  if (!code) {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
    return;
  }
  const body = JSON.stringify({ code });
  socket.end(
    `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
  const cut = setTimeout(() => socket.destroy(), 1_000);
  cut.unref?.();
}

function tokenFrom(url: URL, headers: IncomingMessage['headers']): string | null {
  const q = url.searchParams.get('access_token')?.trim();
  if (q) return q;
  const raw = headers.authorization;
  if (!raw || Array.isArray(raw)) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return m?.[1] ?? null;
}

export const STREAM_TOKEN_SNAPSHOT_UNAVAILABLE = 'ws.stream_token_snapshot_unavailable' as const;

async function hydratePrivateBook(input: {
  hub: PrivateOrderHub;
  book: PrivateBookPort;
  sink: DepthSink;
  userId: string;
  accessToken: string;
  stream: boolean;
  channelSel: PrivateStreamChannel | 'all';
  log: HubLogger;
}): Promise<void> {
  const { hub, book, sink, userId, accessToken, channelSel, log } = input;
  const wantOrders = channelSel === 'all' || channelSel === 'orders';
  const wantPositions = channelSel === 'all' || channelSel === 'positions';
  if (input.stream) {
    try {
      for (const channel of ['orders', 'positions'] as const) {
        if (channel === 'orders' ? wantOrders : wantPositions) {
          sink.send(JSON.stringify({ channel, type: 'status', code: STREAM_TOKEN_SNAPSHOT_UNAVAILABLE, userId }));
        }
      }
    } finally {
      hub.releaseSnapshot(sink);
    }
    return;
  }
  try {
    if (wantOrders) {
      let orders: Awaited<ReturnType<PrivateBookPort['listOpenOrders']>> = [];
      let ordersReadFailed = false;
      try {
        orders = await book.listOpenOrders({ accessToken, userId });
      } catch (err) {
        ordersReadFailed = true;
        log.warn({ userId, err: String(err) }, 'ws-private: open-orders snapshot read failed');
        hub.markEngineUnavailable();
      }
      if (!ordersReadFailed && (orders.length > 0 || !hub.isEngineUnavailable)) {
        hub.sendOrdersSnapshot(sink, userId, orders);
      }
    }
    if (wantPositions) {
      let positions: Awaited<ReturnType<PrivateBookPort['listOpenPositions']>> = [];
      let positionsReadFailed = false;
      try {
        positions = await book.listOpenPositions({ accessToken, userId });
      } catch (err) {
        positionsReadFailed = true;
        log.warn({ userId, err: String(err) }, 'ws-private: open-positions snapshot read failed');
        sink.send(
          JSON.stringify({
            channel: 'positions',
            type: 'status',
            code: POSITIONS_SNAPSHOT_UNAVAILABLE,
            userId,
          }),
        );
      }
      if (!positionsReadFailed) {
        hub.sendPositionsSnapshot(sink, userId, positions);
      }
    }
  } finally {
    hub.releaseSnapshot(sink);
  }
}

function defaultCodSchedule(fn: () => void, delayMs: number): () => void {
  const timer = setTimeout(fn, Math.max(0, Math.min(delayMs, MAX_TIMEOUT_MS)));
  timer.unref?.();
  return () => clearTimeout(timer);
}

function messageText(data: WebSocket.RawData): string | null {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  return null;
}

export function createPrivateWebSocketGateway(options: PrivateWebSocketGatewayOptions): PrivateWebSocketGateway {
  const {
    server,
    hub,
    heartbeatMs,
    log,
    enabled,
    tokens,
    busAttached = () => true,
    book: configuredBook,
    codRange = null,
    tradeCancel = null,
    now = () => Date.now(),
    scheduleCod = defaultCodSchedule,
    liveCredential = null,
    authority = null,
    customerOrigins,
    trustedProxies = [],
    positions = null,
  } = options;
  const book = configuredBook ?? EMPTY_PRIVATE_BOOK;
  const positionsSeed: PositionsSeed | undefined =
    configuredBook?.readOpenPositions !== undefined
      ? (userId, accessToken) => configuredBook.readOpenPositions!({ accessToken, userId })
      : undefined;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_024, perMessageDeflate: false });
  const cod = new CodController({ range: codRange ?? null, now, schedule: scheduleCod, cancel: tradeCancel ?? null });
  let draining = false;

  const alive = new WeakSet<WebSocket>();
  const awaitingPong = new WeakSet<WebSocket>();
  const seats = new WeakMap<WebSocket, PrivateSeat>();
  const expiryTimers = new Set<ReturnType<typeof setTimeout>>();

  function armExpiry(ws: WebSocket, expiresAtMs: number): ReturnType<typeof setTimeout> {
    const delay = Math.max(0, Math.min(expiresAtMs - Date.now(), MAX_TIMEOUT_MS));
    const timer = setTimeout(() => {
      expiryTimers.delete(timer);
      closeExpired(ws);
    }, delay);
    timer.unref?.();
    expiryTimers.add(timer);
    return timer;
  }

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    void (async () => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://gateway.invalid');
      } catch (err) {
        log.warn({ err: String(err) }, 'ws-private: unreadable upgrade URL');
        try {
          reject(socket, 400, 'Bad Request');
        } catch {
        }
        return;
      }
      if (url.pathname !== PRIVATE_STREAM_PATH) return;
      if (foreignUpgradeOrigin(req, customerOrigins)) {
        reject(socket, 403, 'Forbidden');
        return;
      }
      const feedRefuse = marketDataFeedRefuse(url.searchParams);
      if (feedRefuse) {
        writeMarketDataFeedRefuse(socket, feedRefuse);
        return;
      }
      req.url = redactAccessTokenQuery(req.url ?? '/');

      try {
        if (!enabled()) {
          reject(socket, 503, 'Service Unavailable');
          return;
        }
        if (!tokens) {
          reject(socket, 403, 'Forbidden');
          return;
        }

        if (!authority) {
          reject(socket, 503, 'Service Unavailable');
          return;
        }

        const raw = tokenFrom(url, req.headers);
        if (!raw) {
          reject(socket, 401, 'Unauthorized');
          return;
        }

        let userId: string;
        let expiresAtMs: number;
        let hasWrite: boolean;
        let sessionId: string;
        let scopes: string[];
        let apiKeyId: string | undefined;
        let subject: CurrentAuthorityInput;
        let stream: boolean;
        try {
          const verified = await verifyStreamSeatToken(raw, tokens);
          const principal = verified.principal;
          stream = verified.stream;
          if (!principal.userId) {
            reject(socket, 401, 'Unauthorized');
            return;
          }
          if (!principal.scopes.includes('trade:read') && !principal.scopes.includes('trade:write')) {
            reject(socket, 403, 'Forbidden');
            return;
          }
          if (principal.sub_account) {
            reject(socket, 403, 'Forbidden');
            return;
          }
          userId = principal.userId;
          expiresAtMs = principal.expiresAt.getTime();
          hasWrite = principal.scopes.includes('trade:write');
          scopes = [...principal.scopes];
          sessionId = principal.sid;
          apiKeyId = principal.kid;
          subject = {
            userId,
            credential: apiKeyId ? { kind: 'api_key', apiKeyId } : { kind: 'session', sessionId },
          };
        } catch (err) {
          reject(socket, 401, 'Unauthorized', isTokenExpired(err) ? TOKEN_EXPIRED_CODE : undefined);
          return;
        }

        const callerIp = publicCallerIp(req, trustedProxies);
        const requestOrigin = requestOriginFromUpgrade(req);
        const accountId = requestAccountIdFromUpgrade(req);
        const policy = { userId, sessionId, apiKeyId, callerIp, requestOrigin, accountId, ...(stream ? { signedMint: true } : {}) };
        let lease: PrivateAuthorityLease;
        try {
          lease = await PrivateAuthorityLease.acquire({
            port: authority,
            subject,
            jwtExpiresAtMs: expiresAtMs,
            policy,
            additional: liveCredential ? () => assertLiveCredential(liveCredential, policy) : undefined,
          });
        } catch {
          reject(socket, 401, 'Unauthorized');
          return;
        }
        if (!lease.isCurrent() || draining || !enabled() || socket.destroyed) {
          lease.dispose();
          if (!socket.destroyed) reject(socket, 401, 'Unauthorized');
          return;
        }

        const channelSel = parsePrivateChannel(url.searchParams.get('channel'));
        if (channelSel === null) {
          lease.dispose();
          reject(socket, 400, 'Bad Request');
          return;
        }

        wss.handleUpgrade(req, socket, head, (ws) => {
          const attachChannel = channelSel === 'all' ? null : channelSel;
          const seat: PrivateSeat = {
            lease,
            token: raw,
            stream,
            expiresAtMs,
            userId,
            hasWrite,
            sessionId,
            scopes,
            apiKeyId,
            callerIp,
            requestOrigin,
            accountId,
          };
          const live = liveCredential
            ? {
                assert: () => assertLiveCredential(liveCredential, liveCredentialInput(seat)).then(() => undefined),
                onDead: () => {
                  lease.revoke();
                  cod.drop(ws);
                },
              }
            : undefined;
          const sink = sinkFor(ws, seat, live);
          const detach = hub.attach(userId, sink, attachChannel, { holdUntilSnapshot: true });
          if (!detach) {
            lease.dispose();
            try {
              ws.terminate();
            } catch {
            }
            return;
          }

          seats.set(ws, seat);
          alive.add(ws);
          const expiryTimer = armExpiry(ws, expiresAtMs);
          const sendCod = (frame: string) => {
            try {
              if (ws.readyState === ws.OPEN) sink.send(frame);
            } catch {
            }
          };
          const unlisten = cod.listen(userId, sendCod);
          ws.on('pong', () => {
            alive.add(ws);
            awaitingPong.delete(ws);
          });
          let inbound: Promise<void> = Promise.resolve();
          let inboundClosed = false;
          let detachPositions: (() => void) | null = null;
          const openChannels: readonly PrivateStreamChannel[] = attachChannel === null ? PRIVATE_DEFAULT_CHANNELS : [attachChannel];
          ws.on('message', (data) => {
            const receivedAt = now();
            const text = messageText(data);
            if (text === null) return;
            inbound = inbound
              .then(async () => {
                if (inboundClosed || !lease.isCurrent()) return;
                let hasWrite = seat.hasWrite;
                try {
                  const { principal } = await verifyStreamSeatToken(seat.token, tokens);
                  hasWrite = principal.scopes.includes('trade:write');
                  seat.hasWrite = hasWrite;
                  seat.scopes = [...principal.scopes];
                  seat.expiresAtMs = principal.expiresAt.getTime();
                } catch (err) {
                  inboundClosed = true;
                  if (isTokenExpired(err)) closeExpired(ws);
                  else closeUnauthorized(ws);
                  return;
                }
                if (liveCredential) {
                  try {
                    await assertLiveCredential(liveCredential, liveCredentialInput(seat));
                  } catch {
                    lease.revoke();
                    inboundClosed = true;
                    cod.drop(ws);
                    closeUnauthorized(ws);
                    return;
                  }
                }
                if (inboundClosed || !lease.isCurrent() || ws.readyState !== ws.OPEN) return;
                const positionsHandled = await handlePositionsSubscribeText(text, {
                  stream: positions,
                  session: { userId: seat.userId, scopes: seat.scopes },
                  nowIso: new Date(now()).toISOString(),
                  ...(seat.stream ? {} : { accessToken: seat.token }),
                  seed: positionsSeed,
                  send: (frame) => sink.send(frame),
                  onDetach: (detach) => {
                    detachPositions?.();
                    detachPositions = detach;
                  },
                });
                if (positionsHandled) return;
                const subscribeReply = privateSubscribeReply(text, openChannels, { receivedAt, sentAt: now() });
                if (subscribeReply !== null) {
                  sink.send(subscribeReply);
                  return;
                }
                cod.handleText(ws, text, {
                  userId: seat.userId,
                  accessToken: seat.token,
                  hasWrite,
                  ...(seat.stream ? { streamToken: true } : {}),
                  send: sendCod,
                });
              })
              .catch(() => undefined);
          });
          ws.on('error', () => ws.terminate());
          ws.on('close', () => {
            inboundClosed = true;
            detachPositions?.();
            detachPositions = null;
            clearTimeout(expiryTimer);
            expiryTimers.delete(expiryTimer);
            unlisten();
            detach();
            const current = lease.isCurrent();
            lease.dispose();
            if (draining || !current) cod.drop(ws);
            else void cod.disconnect(ws);
          });

          lease.start(() => {
            cod.drop(ws);
            if (Date.now() >= seat.expiresAtMs) {
              closeExpired(ws);
              return;
            }
            closeUnauthorized(ws);
            ws.terminate();
          });

          try {
            const bus = busAttached();
            const announced = channelSel === 'all' ? PRIVATE_DEFAULT_CHANNELS : [channelSel];
            for (const channel of announced) {
              sink.send(JSON.stringify({ channel, type: 'ready', userId, bus }));
            }
          } catch {
          }
          const replay = (frame: string) => {
            try {
              sink.send(frame);
            } catch {
            }
          };
          cod.replayLastFire(userId, replay);
          log.info({ userId }, 'ws-private: client connected');
          void hydratePrivateBook({ hub, book, sink, userId, accessToken: raw, stream, channelSel, log });
        });
      } catch (err) {
        log.warn({ err: String(err) }, 'ws-private: upgrade failed');
        try {
          reject(socket, 500, 'Internal Server Error');
        } catch {
        }
      }
    })();
  };

  server.on('upgrade', onUpgrade);

  const heartbeat = setInterval(() => {
    hub.sweepLag();
    positions?.heartbeat(new Date(now()).toISOString());
    for (const ws of wss.clients) {
      const seat = seats.get(ws);
      if (seat && !seat.lease.isCurrent()) {
        closeUnauthorized(ws);
        continue;
      }
      if (seat && liveCredential) {
        void assertLiveCredential(liveCredential, liveCredentialInput(seat)).then(
          () => undefined,
          () => {
            if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
              seat.lease.revoke();
              cod.drop(ws);
              closeUnauthorized(ws);
            }
          },
        );
      }
      if (seat && tokens) {
        void verifyStreamSeatToken(seat.token, tokens).then(
          ({ principal }) => {
            if (ws.readyState !== ws.OPEN) return;
            seat.expiresAtMs = principal.expiresAt.getTime();
          },
          (err: unknown) => (isTokenExpired(err) ? closeExpired(ws) : closeUnauthorized(ws)),
        );
      }
      if (!alive.has(ws)) {
        if (seat && liveCredential && !awaitingPong.has(ws)) {
          awaitingPong.add(ws);
          try {
            ws.ping();
          } catch {
            ws.terminate();
          }
          continue;
        }
        if (seat && liveCredential) {
          void assertLiveCredential(liveCredential, liveCredentialInput(seat)).then(
            () => {
              if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
                awaitingPong.add(ws);
                try {
                  ws.ping();
                } catch {
                  ws.terminate();
                }
              }
            },
            () => {
              if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
                seat.lease.revoke();
                cod.drop(ws);
                closeUnauthorized(ws);
              }
            },
          );
        } else {
          ws.terminate();
        }
        continue;
      }
      alive.delete(ws);
      awaitingPong.add(ws);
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
    get armedCount() {
      return cod.armedCount;
    },
    async close(reason: string) {
      draining = true;
      cod.dispose();
      clearInterval(heartbeat);
      for (const timer of expiryTimers) clearTimeout(timer);
      expiryTimers.clear();
      server.off('upgrade', onUpgrade);
      const copy = resolveWsCopy(reason);
      await hub.close(copy);
      for (const client of wss.clients) {
        seats.get(client)?.lease.dispose();
        try {
          client.close(CLOSE_GOING_AWAY, closeReason(copy));
        } catch {
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
