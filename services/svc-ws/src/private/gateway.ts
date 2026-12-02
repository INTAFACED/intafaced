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

/**
 * Authenticated private stream (orders, fills, positions).
 *
 * Separate path from the public `/stream` so the public port never grows a
 * credential. Token is `?access_token=` on the upgrade URL (browsers cannot
 * set Authorization on WebSocket upgrades reliably).
 *
 * `?channel=orders|fills|positions|balances` selects one catalog. Omitted (or empty)
 * announces and fans all three — back-compat. Unknown channel is HTTP 400.
 * Positions updates still only arrive when `trade.futures` publishes
 * `positionUpdated`; a positions ready frame is not a fabricated book.
 *
 * When `tokens` is null the private path is disabled (403 on upgrade).
 */

export const PRIVATE_STREAM_PATH = '/private/stream';

/**
 * Open-positions hydrate threw. Not a snapshot, so a client cannot read it as
 * `{ positions: [] }` — that frame is reserved for a read that succeeded empty.
 */
export const POSITIONS_SNAPSHOT_UNAVAILABLE = 'positions.snapshot_unavailable' as const;

/** Application close: access token `exp` elapsed (HTTP 401 is upgrade-only). */
export const CLOSE_UNAUTHORIZED = 4003;

/**
 * The typed code a client branches on when its access token's lifetime has passed (J-developer-09 #2): an error frame
 * on the open stream before the 4003 close, and the body of the 401 that refuses a new connection with the spent
 * token. The close reason stays the copy key `ws.close.token_expired`.
 */
export const TOKEN_EXPIRED_CODE = 'ws.token_expired' as const;

/** How long a stream told its token expired has to read the frame and the close before the socket is cut. */
const EXPIRED_CLOSE_GRACE_MS = 1_000;

/** Refused `{ op: 'subscribe', channels }`: the channel is not one this connection was opened for. */
export const PRIVATE_CHANNEL_NOT_OPEN = 'ws.private_channel_not_open' as const;
/** Refused `{ op: 'subscribe', channels }`: no channel named. */
export const PRIVATE_SUBSCRIBE_CHANNELS_REQUIRED = 'ws.subscribe_channels_required' as const;

/**
 * The private door's answer to `{ op: 'subscribe', id, channels: [{ ch }] }`, or null when the text is not that op.
 *
 * The channel is chosen on the upgrade URL (`?channel=`, or all three), so a subscribe op adds nothing: it is
 * acknowledged when every channel it names is one this connection already carries, and refused by a typed code when
 * one is not. It never widens what the connection streams. `{ op: 'subscribe', channel: 'positions' }` (no
 * `channels` array) stays the positions journal's own op.
 */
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

/** `setTimeout` delay is a 32-bit signed int; longer waits fire immediately. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * The channels `/private/stream?channel=` serves; `parsePrivateChannel` accepts exactly these. `balances` (J-cex-spot-15
 * #9: the person's own venue balance changes) is opened only by name.
 */
export const PRIVATE_CHANNELS: readonly PrivateStreamChannel[] = ['orders', 'fills', 'positions', 'balances'];
/** The channels an omitted `?channel=` opens: the three it always opened, so a connection that names none streams as before. */
const PRIVATE_DEFAULT_CHANNELS: readonly PrivateStreamChannel[] = ['orders', 'fills', 'positions'];

/**
 * Drop `access_token` from a request-target so access logs never store the credential.
 * Query parse uses a fixed base — the Host header is not involved.
 */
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

/**
 * `null` = unknown (caller 400s). `'all'` = omitted/empty query (three frames).
 * Mirrors public `parseChannel` shape, with a different default.
 */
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
  /** Null ⇒ private path refuses all upgrades. */
  readonly tokens: TokenConfig | null;
  /**
   * Whether private bus consumers are attached. Ready frames include `bus: true|false`
   * so a client can tell "quiet market" from "unsubscribed — will miss updates".
   * Defaults to true when omitted (unit tests that do not wire a bus).
   */
  readonly busAttached?: () => boolean;
  /**
   * Current open orders (and positions). Tests inject a fake; production uses
   * `HttpPrivateBookPort` against svc-trade `GET /api/v1/orders/open`.
   * Omitted → honest empty snapshot (`orders: []`), not omitted frames.
   */
  readonly book?: PrivateBookPort;
  /** Owner socket. Null/omit → arm refuses `cod.lease_range_unconfigured`. */
  readonly codRange?: CodLeaseRange | null;
  /** Optional user-token cancel-all. Missing → fire reports OUTCOME_UNKNOWN. */
  readonly tradeCancel?: TradeCancelPort | null;
  readonly now?: () => number;
  readonly scheduleCod?: (fn: () => void, delayMs: number) => () => void;
  /**
   * Explicit supplemental adapter, primarily for existing policy tests. It
   * cannot substitute for the mandatory identity authority lease.
   */
  readonly liveCredential?: LiveCredentialPort | null;
  /** Mandatory positive authority for every private seat; missing refuses upgrades. */
  readonly authority?: CurrentAuthorityPort | null;
  /**
   * Sequenced positions journal. Omitted refuses `positions` subscribe with
   * `ws.positions_source_unavailable` and leaves the existing fan-out alone.
   */
  readonly positions?: PositionsStream | null;
  /**
   * Customer page origins (`EDGE_ALLOWED_ORIGINS`). Undefined disables the
   * check so older tests keep their shape. An empty list still refuses a
   * foreign Origin. Missing Origin and a same-host Origin stay allowed.
   */
  readonly customerOrigins?: readonly string[];
  /**
   * The reverse proxy's exact addresses (`WS_TRUST_PROXY`): its `x-forwarded-for` names the caller a key's IP allowlist
   * is checked against (`publicCallerIp`). Omitted: the TCP peer.
   */
  readonly trustedProxies?: readonly string[];
}

export interface PrivateWebSocketGateway {
  readonly connections: number;
  /** COD leases on this replica. Revoke must drop to 0 without `cod.fired`. */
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
      /* ignore */
    }
  }
}

/**
 * The token's lifetime passed: say so by the typed code, then close 4003. The frame goes straight to the socket — the
 * seat's lease is already over, so the sink would drop it. The socket is cut after a short grace if the client never
 * answers the close.
 */
function closeExpired(socket: WebSocket): void {
  if (socket.readyState === socket.OPEN) {
    try {
      socket.send(JSON.stringify({ type: 'error', code: TOKEN_EXPIRED_CODE }));
    } catch {
      /* ignore */
    }
  }
  closeUnauthorized(socket);
  const cut = setTimeout(() => {
    try {
      socket.terminate();
    } catch {
      /* ignore */
    }
  }, EXPIRED_CLOSE_GRACE_MS);
  cut.unref?.();
}

const isTokenExpired = (err: unknown): boolean => err instanceof AuthError && err.code === 'token.expired';

/**
 * Verify a private-stream token: a platform access token, or a stream token (`POST /api/v1/stream/token`), which is
 * minted for the stream audience and opens no other door. `stream` says which one it was, so a re-check uses the same
 * audience. A spent platform token is reported as spent and never tried as a stream token.
 */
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
  /** Opened with a stream token (the stream audience), which only a signed request could mint. */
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

/**
 * One live-credential check at a time. The next frame's assert starts only
 * after the previous assert settles, so a later failure cannot close the
 * socket and then let an earlier frame out. A rejection latches the sink:
 * `onDead` once, close, and no `socket.send` for a frame still waiting.
 */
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
  // A named refusal carries its code in the body; end() flushes it before the socket closes.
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

/** Named on a stream-token seat in place of the open orders and positions snapshot, which svc-trade reads only for the platform audience. */
export const STREAM_TOKEN_SNAPSHOT_UNAVAILABLE = 'ws.stream_token_snapshot_unavailable' as const;

async function hydratePrivateBook(input: {
  hub: PrivateOrderHub;
  book: PrivateBookPort;
  sink: DepthSink;
  userId: string;
  accessToken: string;
  /** Opened with a stream token: svc-trade will not read with it, so the snapshot is named unavailable, not attempted. */
  stream: boolean;
  channelSel: PrivateStreamChannel | 'all';
  log: HubLogger;
}): Promise<void> {
  const { hub, book, sink, userId, accessToken, channelSel, log } = input;
  const wantOrders = channelSel === 'all' || channelSel === 'orders';
  const wantPositions = channelSel === 'all' || channelSel === 'positions';
  if (input.stream) {
    // Live updates still flow; only the starting snapshot is missing, and it says so per channel. A refused read here
    // must not mark the shared hub's engine down for everyone.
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
        // Same disclosure as a matching-down seed: name it, do not publish [].
        hub.markEngineUnavailable();
      }
      // Matching-down is named on the hub. An empty reconnect snapshot next to
      // that — or in place of a thrown read — looks like a book that is empty.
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
  // The positions channel seeds only through the strict read. `listOpenPositions`
  // still feeds the connect-time hydrate and still turns a miss into [].
  const positionsSeed: PositionsSeed | undefined =
    configuredBook?.readOpenPositions !== undefined
      ? (userId, accessToken) => configuredBook.readOpenPositions!({ accessToken, userId })
      : undefined;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_024, perMessageDeflate: false });
  const cod = new CodController({ range: codRange ?? null, now, schedule: scheduleCod, cancel: tradeCancel ?? null });
  let draining = false;

  /**
   * Sockets that have not answered the last ping. Same contract as the public
   * gateway: a client that stops ponging is not a subscriber, it is hub work
   * for nobody — TCP will not tell us for minutes, so we terminate.
   * `awaitingPong` is set only after a ping is sent. A seat that is not yet
   * in `alive` on the first tick is not a missed pong.
   */
  const alive = new WeakSet<WebSocket>();
  const awaitingPong = new WeakSet<WebSocket>();
  /**
   * Access token + `exp` for each open seat. Upgrade verifies once; a timer
   * closes at `exp` so a quiet seat cannot stay OPEN until the next heartbeat.
   * Outbound send and heartbeat re-check as a second gate.
   */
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
      // Fixed base — never Host. Path+query live on `req.url`. A Host-derived
      // base can throw (e.g. `Host: a b`) *before* the private-path check; the
      // catch below would then HTTP-500/destroy a socket the public gateway
      // already upgraded on the same server. That is a co-mount isolation break.
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://gateway.invalid');
      } catch (err) {
        // Destroy the socket — a bare return leaves the TCP upgrade hung until
        // the client times out, and on co-mount a public-path parse throw used
        // to abort this listener before we could even get here.
        log.warn({ err: String(err) }, 'ws-private: unreadable upgrade URL');
        try {
          reject(socket, 400, 'Bad Request');
        } catch {
          /* already gone */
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
      // Strip the credential before any later logger reads `req.url`.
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
          // A spent token is named, so a client knows to fetch a fresh one rather than suspect its credential.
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
          // Capacity refuse closes the sink inside attach — never announce ready
          // for a subscription the hub did not take (fail-closed, no false start).
          if (!detach) {
            lease.dispose();
            // sink.close may race the client open; terminate so the client always
            // sees a hard end and does not sit half-open with zero ready frames.
            try {
              ws.terminate();
            } catch {
              /* ignore */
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
              /* ignore */
            }
          };
          const unlisten = cod.listen(userId, sendCod);
          ws.on('pong', () => {
            alive.add(ws);
            awaitingPong.delete(ws);
          });
          // Inbound: COD arm/renew/disarm only. Anything else stays ignored.
          // L1073: one chain per socket so verification awaits cannot reorder
          // COD commands; each step runs after the previous settles.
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
                  // Break F1: graceful close() fires 'close' later; stop queued frames now.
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
                  // svc-trade reads open positions only for the platform audience: a stream-token seat gets the typed refusal.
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
          // terminate() still emits close — free the hub seat and the exp timer.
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
            // The lease ends at the token's own `exp` too: that end is named, the others (revoked, denied) are not.
            if (Date.now() >= seat.expiresAtMs) {
              closeExpired(ws);
              return;
            }
            closeUnauthorized(ws);
            ws.terminate();
          });

          try {
            // `bus` is honesty, not a second auth: false means the process has no
            // private consumer yet (or it failed), so silence is unsubscribed not quiet.
            const bus = busAttached();
            const announced = channelSel === 'all' ? PRIVATE_DEFAULT_CHANNELS : [channelSel];
            for (const channel of announced) {
              sink.send(JSON.stringify({ channel, type: 'ready', userId, bus }));
            }
          } catch {
            /* ignore */
          }
          const replay = (frame: string) => {
            try {
              sink.send(frame);
            } catch {
              /* ignore */
            }
          };
          cod.replayLastFire(userId, replay);
          log.info({ userId }, 'ws-private: client connected');
          void hydratePrivateBook({ hub, book, sink, userId, accessToken: raw, stream, channelSel, log });
        });
      } catch (err) {
        // Only runs for PRIVATE_STREAM_PATH after the early return above.
        log.warn({ err: String(err) }, 'ws-private: upgrade failed');
        try {
          reject(socket, 500, 'Internal Server Error');
        } catch {
          /* ignore */
        }
      }
    })();
  };

  server.on('upgrade', onUpgrade);

  /**
   * A socket that stopped answering is not a private subscriber — it still holds
   * a hub seat and keeps the process computing frames for nobody. Mirror public
   * `/stream`: miss one pong window → terminate.
   */
  const heartbeat = setInterval(() => {
    // Quiet lag: free seats held by slow consumers even when no events publish.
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
        // First ping cycle: not-in-alive without a prior ping is not a miss.
        if (seat && liveCredential && !awaitingPong.has(ws)) {
          awaitingPong.add(ws);
          try {
            ws.ping();
          } catch {
            ws.terminate();
          }
          continue;
        }
        // Missed pong on a still-live private seat is not 1006 — identity
        // heartbeat already drops revoked seats 4003. terminate() here killed
        // KEEP across 40ms tests (`session-revoked-stream`, recovery-mint-key).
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
          /* ignore */
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
