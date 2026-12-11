import { TEST_AUTHORITY } from '../test-support/authority.js';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { ORDERS_ENGINE_UNAVAILABLE, PrivateOrderHub } from './hub.js';
import { CLOSE_UNAUTHORIZED, createPrivateWebSocketGateway, POSITIONS_SNAPSHOT_UNAVAILABLE, PRIVATE_STREAM_PATH, sinkFor, type PrivateWebSocketGateway } from './gateway.js';
import type { PrivateBookPort } from './book.js';
import type { HubLogger } from '../depth/hub.js';

const SECRET = 'test-access-secret-at-least-32-chars!!';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const SESSION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const POSITION = {
  positionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  userId: USER,
  marketId: 'btc-usdt-perp',
  symbol: 'BTC/USDT:USDT',
  status: 'open' as const,
  side: 'long' as const,
  contracts: '1',
  entryPrice: '100',
  markPrice: '101',
  notional: '101',
  leverage: '2',
  collateral: '50.5',
  unrealizedPnl: '1',
  realizedPnl: '0',
  liquidationPrice: '80',
  marginMode: 'cross' as const,
  fundingPaid: '0',
  ts: '2026-07-31T00:00:00.000Z',
};

const LAST_OWN_ORDER = {
  orderId: '99999999-9999-4999-8999-999999999999',
  userId: USER,
  marketId: 'btc-usdt',
  status: 'open' as const,
  side: 'buy' as const,
  type: 'limit' as const,
  qty: '2',
  filledQty: '0',
  price: '100',
  clientOrderId: null,
  ts: '2026-07-31T00:00:09.000Z',
};

const tokens: TokenConfig = {
  secret: SECRET,
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

class Client {
  readonly socket: WebSocket;
  readonly frames: string[] = [];
  closed: { code: number; reason: string } | null = null;
  readonly #waiters: Array<{ count: number; resolve: () => void }> = [];

  constructor(url: string, headers?: Record<string, string>) {
    this.socket = new WebSocket(url, { headers });
    this.socket.on('message', (data) => {
      this.frames.push(data.toString());
      this.#settle();
    });
    this.socket.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.#settle();
    });
    this.socket.on('error', () => undefined);
  }

  #settle(): void {
    for (const waiter of [...this.#waiters]) {
      if (this.frames.length >= waiter.count || this.closed) {
        this.#waiters.splice(this.#waiters.indexOf(waiter), 1);
        waiter.resolve();
      }
    }
  }

  async frameCount(count: number): Promise<void> {
    if (this.frames.length >= count || this.closed) return;
    await new Promise<void>((resolve) => this.#waiters.push({ count, resolve }));
  }

  async openOrClose(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN || this.closed) return;
    await new Promise<void>((resolve) => {
      this.socket.once('open', () => resolve());
      this.socket.once('close', () => resolve());
    });
  }

  parsed(): Array<Record<string, unknown>> {
    return this.frames.map((f) => JSON.parse(f) as Record<string, unknown>);
  }

  async untilSnapshot(channel: 'orders' | 'positions' = 'orders'): Promise<void> {
    for (;;) {
      if (this.parsed().some((f) => f.channel === channel && f.type === 'snapshot')) return;
      if (this.closed) throw new Error(`closed before ${channel} snapshot`);
      await this.frameCount(this.frames.length + 1);
    }
  }
}

describe('private WebSocket gateway', () => {
  let server: Server;
  let hub: PrivateOrderHub;
  let gateway: PrivateWebSocketGateway;
  let baseUrl: string;
  let httpHost: string;
  let httpPort: number;
  let enabled = true;

  afterEach(async () => {
    enabled = true;
    await gateway?.close('test done');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function boot(
    opts: {
      tokens: TokenConfig | null;
      maxConnections?: number;
      maxConnectionsPerUser?: number;
      heartbeatMs?: number;
      busAttached?: () => boolean;
      book?: PrivateBookPort;
      log?: HubLogger;
    } = { tokens },
  ): Promise<void> {
    hub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: opts.maxConnections ?? 10,
      maxConnectionsPerUser: opts.maxConnectionsPerUser ?? opts.maxConnections ?? 10,
    });
    server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');
    httpHost = '127.0.0.1';
    httpPort = addr.port;
    baseUrl = `ws://127.0.0.1:${addr.port}`;
    gateway = createPrivateWebSocketGateway({
      authority: TEST_AUTHORITY,
      server,
      hub,
      heartbeatMs: opts.heartbeatMs ?? 30_000,
      log: opts.log ?? { info: () => undefined, warn: () => undefined },
      enabled: () => enabled,
      tokens: opts.tokens,
      busAttached: opts.busAttached,
      book: opts.book,
    });
  }

  async function accessToken(scopes: string[], cfg: TokenConfig = tokens, userId: string = USER): Promise<string> {
    const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes }, cfg);
    return token;
  }

  function upgradeStatus(path: string, headers: Record<string, string> = {}): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: httpHost,
          port: httpPort,
          path,
          method: 'GET',
          headers: {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
            ...headers,
          },
        },
        (res) => {
          resolve(res.statusCode ?? 0);
          res.resume();
        },
      );
      req.on('upgrade', (_res, socket) => {
        socket.destroy();
        resolve(101);
      });
      req.on('error', reject);
      req.end();
    });
  }




  it('closes /private/stream after access token expiry and never sends a position', async () => {
    const shortLived: TokenConfig = { ...tokens, accessTtlSeconds: 2 };
    await boot({ tokens: shortLived, heartbeatMs: 60_000 });
    const issued = await issueAccessToken({ userId: USER, sessionId: SESSION, scopes: ['trade:read'] }, shortLived);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${issued.token}`);
    await client.untilSnapshot('positions');
    expect(client.closed).toBeNull();

    hub.publishPosition(POSITION);
    await client.frameCount(client.frames.length + 1);
    expect(client.parsed().some((f) => f.channel === 'positions' && f.type !== 'ready' && f.type !== 'snapshot')).toBe(true);

    const waitMs = Math.max(50, issued.expiresAt.getTime() - Date.now()) + 1_000;
    await vi.waitFor(() => expect(client.closed).not.toBeNull(), { timeout: waitMs });
    expect(client.closed!.code).toBe(CLOSE_UNAUTHORIZED);
    await vi.waitFor(() => expect(hub.connections).toBe(0));
    hub.publishPosition({ ...POSITION, contracts: '9', ts: '2026-07-31T00:00:01.000Z' });
    const live = client.parsed().filter((f) => f.channel === 'positions' && f.type !== 'ready' && f.type !== 'snapshot');
    expect(live).toHaveLength(1);
    expect(live[0]!.contracts).toBe('1');
  }, 15_000);













  it('channel=orders announces only orders and drops fills/positions data', async () => {
    await boot();
    const token = await accessToken(['trade:read']);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}&channel=orders`);
    await client.frameCount(1);
    await client.untilSnapshot('orders');
    expect(client.parsed()[0]).toMatchObject({ channel: 'orders', type: 'ready', userId: USER, bus: true });
    expect(client.parsed().find((f) => f.type === 'snapshot')).toMatchObject({ channel: 'orders', orders: [] });

    hub.publish({
      orderId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      userId: USER,
      marketId: 'btc-usdt',
      status: 'open',
      side: 'buy',
      type: 'limit',
      qty: '1.5',
      filledQty: '0',
      price: '64000.5',
      clientOrderId: null,
      ts: '2026-07-31T00:00:00.000Z',
    });
    hub.publishFill({
      fillId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      orderId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      userId: USER,
      marketId: 'btc-usdt',
      side: 'buy',
      liquidity: 'taker',
      price: '64000.5',
      qty: '0.25',
      quoteAmount: '16000.125',
      feeAsset: 'USDT',
      feeAmount: '16.000125',
      feeBps: 10,
      sequence: 42,
      ts: '2026-07-31T00:00:01.000Z',
    });
    hub.publishPosition({
      positionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      userId: USER,
      marketId: 'btc-usdt-perp',
      symbol: 'BTC/USDT:USDT',
      status: 'open',
      side: 'long',
      contracts: '1',
      entryPrice: '100',
      markPrice: '101',
      notional: '101',
      leverage: '2',
      collateral: '50.5',
      unrealizedPnl: '1',
      realizedPnl: '0',
      liquidationPrice: '80',
      marginMode: 'cross',
      fundingPaid: '0',
      ts: '2026-07-31T00:00:00.000Z',
    });
    hub.publish(LAST_OWN_ORDER);
    await client.frameCount(client.parsed().length + 2);
    const data = client.parsed().filter((f) => f.type !== 'ready' && f.type !== 'snapshot');
    expect(data).toHaveLength(2);
    expect(data.map((f) => f.channel)).toEqual(['orders', 'orders']);
    expect(data[1]!.orderId).toBe(LAST_OWN_ORDER.orderId);
    client.socket.close();
  });

  it('channel=fills announces only fills and does not invent positions', async () => {
    await boot();
    const token = await accessToken(['trade:write']);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}&channel=fills`);
    await client.frameCount(1);
    expect(JSON.parse(client.frames[0]!)).toMatchObject({ channel: 'fills', type: 'ready', userId: USER });

    hub.publishFill({
      fillId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      orderId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      userId: USER,
      marketId: 'btc-usdt',
      side: 'buy',
      liquidity: 'taker',
      price: '64000.5',
      qty: '0.25',
      quoteAmount: '16000.125',
      feeAsset: 'USDT',
      feeAmount: '16.000125',
      feeBps: 10,
      sequence: 42,
      ts: '2026-07-31T00:00:01.000Z',
    });
    await client.frameCount(2);
    expect(JSON.parse(client.frames[1]!).channel).toBe('fills');
    expect(client.frames).toHaveLength(2);
    expect(client.parsed().every((f) => f.channel === 'fills')).toBe(true);
    expect(client.parsed().some((f) => f.type === 'snapshot')).toBe(false);
    client.socket.close();
  });


  it("channel=orders still never delivers another user's order", async () => {
    await boot();
    const token = await accessToken(['trade:read']);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}&channel=orders`);
    await client.frameCount(1);
    await client.untilSnapshot('orders');
    const before = client.frames.length;
    hub.publish({
      orderId: '11111111-1111-4111-8111-111111111111',
      userId: OTHER,
      marketId: 'btc-usdt',
      status: 'open',
      side: 'sell',
      type: 'market',
      qty: '9',
      filledQty: '0',
      price: null,
      clientOrderId: null,
      ts: '2026-07-31T00:00:02.000Z',
    });
    hub.publish(LAST_OWN_ORDER);
    await client.frameCount(before + 1);
    expect(client.frames).toHaveLength(before + 1);
    expect(client.parsed().at(-1)).toMatchObject({ orderId: LAST_OWN_ORDER.orderId, userId: USER });
    client.socket.close();
  });




  it("never delivers another user's position over the socket", async () => {
    await boot();
    const token = await accessToken(['trade:write']);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}`);
    await client.untilSnapshot('positions');
    const before = client.frames.length;

    hub.publishPosition({
      positionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      userId: OTHER,
      marketId: 'btc-usdt-perp',
      symbol: 'BTC/USDT:USDT',
      status: 'open',
      side: 'short',
      contracts: '9',
      entryPrice: '1',
      markPrice: '1',
      notional: '9',
      leverage: '1',
      collateral: '9',
      unrealizedPnl: '0',
      realizedPnl: '0',
      liquidationPrice: null,
      marginMode: 'isolated',
      fundingPaid: '0',
      ts: '2026-07-31T00:00:00.000Z',
    });

    hub.publish(LAST_OWN_ORDER);
    await client.frameCount(before + 1);
    expect(client.frames).toHaveLength(before + 1);
    expect(client.parsed().at(-1)).toMatchObject({ orderId: LAST_OWN_ORDER.orderId, userId: USER });
    client.socket.close();
  });

  it('ignores inbound client frames that are not COD commands', async () => {
    await boot();
    const token = await accessToken(['trade:read']);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}`);
    await client.untilSnapshot('orders');
    await client.untilSnapshot('positions');
    const inboundBefore = client.frames.length;
    client.socket.send(JSON.stringify({ op: 'subscribe', channel: 'orders' }));
    client.socket.send('not-json');
    client.socket.send(JSON.stringify({ op: 'subscribe', id: 'last', channels: [{ ch: 'orders' }] }));
    await client.frameCount(inboundBefore + 1);
    expect(client.frames).toHaveLength(inboundBefore + 1);
    expect(client.parsed().at(-1)).toMatchObject({ op: 'ack', for: 'subscribe', id: 'last' });
    expect(client.closed).toBeNull();
    client.socket.close();
  });



  it('terminates a private socket that never answers pong and frees the hub seat', async () => {
    await boot({ tokens, heartbeatMs: 50 });
    const token = await accessToken(['trade:read']);
    const dead = new WebSocket(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}`, {
      autoPong: false,
    });
    dead.on('error', () => undefined);

    let frames = 0;
    dead.on('message', () => {
      frames++;
    });

    await vi.waitFor(() => expect(frames, 'ready frames never arrived').toBeGreaterThanOrEqual(3), { timeout: 3_000 });
    expect(hub.connections).toBe(1);

    await vi.waitFor(() => expect(dead.readyState).toBe(WebSocket.CLOSED), { timeout: 2_000 });
    await vi.waitFor(() => expect(hub.connections).toBe(0), { timeout: 2_000 });
  }, 15_000);

  it('refuses a user past per-user cap while another user still connects', async () => {
    await boot({ tokens, maxConnections: 20, maxConnectionsPerUser: 2 });
    const tokenA = await accessToken(['trade:read'], tokens, USER);
    const tokenB = await accessToken(['trade:read'], tokens, OTHER);

    const a1 = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${tokenA}`);
    const a2 = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${tokenA}`);
    await a1.frameCount(3);
    await a2.frameCount(3);
    expect(hub.connections).toBe(2);

    const a3 = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${tokenA}`);
    await a3.openOrClose();
    await vi.waitFor(() => expect(a3.closed).not.toBeNull(), { timeout: 1_000 });
    expect(
      a3.frames.filter((f) => {
        try {
          return JSON.parse(f).type === 'ready';
        } catch {
          return false;
        }
      }),
    ).toHaveLength(0);
    expect(a3.closed).not.toBeNull();
    expect(hub.connections).toBe(2);

    const b1 = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${tokenB}`);
    await b1.frameCount(3);
    expect(hub.connections).toBe(3);
    expect(b1.parsed().filter((f) => f.type === 'ready')).toHaveLength(3);

    a1.socket.close();
    a2.socket.close();
    b1.socket.close();
    if (!a3.closed) a3.socket.close();
  });


  it('channel=orders names a thrown book read — not an empty snapshot', async () => {
    await boot({
      tokens,
      book: {
        async listOpenOrders() {
          throw new Error('svc-trade unreachable');
        },
        async listOpenPositions() {
          return [];
        },
      },
    });
    const token = await accessToken(['trade:read']);
    const client = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}&channel=orders`);
    for (;;) {
      if (client.parsed().some((f) => f.type === 'status' && f.code === ORDERS_ENGINE_UNAVAILABLE)) break;
      if (client.closed) throw new Error('closed before orders read failure');
      await client.frameCount(client.frames.length + 1);
    }
    expect(client.parsed().find((f) => f.type === 'status')).toEqual({
      type: 'status',
      code: ORDERS_ENGINE_UNAVAILABLE,
      channel: 'orders',
      userId: USER,
    });
    expect(client.parsed().some((f) => f.channel === 'orders' && f.type === 'snapshot')).toBe(false);
    expect(client.parsed().every((f) => f.channel === 'orders')).toBe(true);
    client.socket.close();
  });

  it('a thrown open book read is not an empty snapshot; a successful empty read still is', async () => {
    await boot({
      tokens,
      book: {
        async listOpenOrders() {
          throw new Error('open orders unread');
        },
        async listOpenPositions() {
          throw new Error('open positions unread');
        },
      },
    });
    const token = await accessToken(['trade:read']);
    const failed = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${token}`);
    for (;;) {
      const parsed = failed.parsed();
      const ordersNamed = parsed.some((f) => f.type === 'status' && f.code === ORDERS_ENGINE_UNAVAILABLE && f.channel === 'orders');
      const positionsNamed = parsed.some(
        (f) => f.type === 'status' && f.code === POSITIONS_SNAPSHOT_UNAVAILABLE && f.channel === 'positions',
      );
      if (ordersNamed && positionsNamed) break;
      if (failed.closed) throw new Error('closed before failed book read was named');
      await failed.frameCount(failed.frames.length + 1);
    }
    const failedFrames = failed.parsed();
    expect(
      failedFrames.some((f) => f.type === 'snapshot' && f.channel === 'orders' && Array.isArray(f.orders) && f.orders.length === 0),
    ).toBe(false);
    expect(
      failedFrames.some(
        (f) => f.type === 'snapshot' && f.channel === 'positions' && Array.isArray(f.positions) && f.positions.length === 0,
      ),
    ).toBe(false);
    failed.socket.close();

    await gateway.close('next case');
    await new Promise<void>((resolve) => server.close(() => resolve()));

    await boot({
      tokens,
      book: {
        async listOpenOrders() {
          return [];
        },
        async listOpenPositions() {
          return [];
        },
      },
    });
    const empty = new Client(`${baseUrl}${PRIVATE_STREAM_PATH}?access_token=${await accessToken(['trade:read'])}`);
    await empty.untilSnapshot('orders');
    await empty.untilSnapshot('positions');
    expect(empty.parsed().find((f) => f.channel === 'orders' && f.type === 'snapshot')).toEqual({
      channel: 'orders',
      type: 'snapshot',
      userId: USER,
      orders: [],
    });
    expect(empty.parsed().find((f) => f.channel === 'positions' && f.type === 'snapshot')).toEqual({
      channel: 'positions',
      type: 'snapshot',
      userId: USER,
      positions: [],
    });
    empty.socket.close();
  });
});

type HeldAssert = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
};

function holdAssert(): HeldAssert {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function openSinkSocket(): {
  socket: WebSocket;
  sent: string[];
  closes: Array<{ code: number; reason: string }>;
} {
  const sent: string[] = [];
  const closes: Array<{ code: number; reason: string }> = [];
  const socket = {
    OPEN: WebSocket.OPEN,
    CONNECTING: WebSocket.CONNECTING,
    CLOSING: WebSocket.CLOSING,
    CLOSED: WebSocket.CLOSED,
    readyState: WebSocket.OPEN as number,
    bufferedAmount: 0,
    send(data: unknown) {
      sent.push(String(data));
    },
    close(code?: number, reason?: string) {
      socket.readyState = WebSocket.CLOSING;
      closes.push({ code: code ?? 0, reason: String(reason ?? '') });
    },
    terminate() {
      socket.readyState = WebSocket.CLOSED;
    },
  };
  return { socket: socket as WebSocket, sent, closes };
}

async function drainMicrotasks(): Promise<void> {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe('private sink live-credential send order', () => {
  it('starts the next assert only after the previous one settles, and a rejection sends nothing further', async () => {
    const { socket, sent, closes } = openSinkSocket();
    const held: HeldAssert[] = [];
    let dead = 0;
    const sink = sinkFor(
      socket,
      { expiresAtMs: Date.now() + 60_000, lease: { isCurrent: () => true } },
      {
        assert() {
          const gate = holdAssert();
          held.push(gate);
          return gate.promise;
        },
        onDead() {
          dead += 1;
        },
      },
    );

    sink.send('order');
    sink.send('fill');
    expect(held).toHaveLength(1);
    expect(sent).toEqual([]);

    held[0]!.resolve();
    await drainMicrotasks();
    expect(sent).toEqual(['order']);
    expect(held).toHaveLength(2);
    expect(dead).toBe(0);
    expect(closes).toEqual([]);

    sink.send('position');
    expect(held).toHaveLength(2);

    held[1]!.reject(new Error('revoked'));
    await drainMicrotasks();
    expect(sent).toEqual(['order']);
    expect(dead).toBe(1);
    expect(closes).toHaveLength(1);
    expect(closes[0]!.code).toBe(CLOSE_UNAUTHORIZED);

    sink.send('position');
    await drainMicrotasks();
    expect(held).toHaveLength(2);
    expect(sent).toEqual(['order']);
    expect(dead).toBe(1);
    expect(closes).toHaveLength(1);
  });

  it('sends frames in call order when the earlier live assert is slower', async () => {
    const { socket, sent, closes } = openSinkSocket();
    const held: HeldAssert[] = [];
    let dead = 0;
    const sink = sinkFor(
      socket,
      { expiresAtMs: Date.now() + 60_000, lease: { isCurrent: () => true } },
      {
        assert() {
          const gate = holdAssert();
          const index = held.length;
          held.push(gate);
          if (index === 1) queueMicrotask(() => gate.resolve());
          return gate.promise;
        },
        onDead() {
          dead += 1;
        },
      },
    );

    sink.send('order');
    sink.send('fill');
    expect(held).toHaveLength(1);
    expect(sent).toEqual([]);

    held[0]!.resolve();
    await drainMicrotasks();
    expect(sent).toEqual(['order', 'fill']);
    expect(held).toHaveLength(2);
    expect(dead).toBe(0);
    expect(closes).toEqual([]);
  });
});

describe('private sink queued bytes and authority expiry', () => {
  it('counts frames held by credential checks as buffered bytes and clears them on close', async () => {
    const { socket, sent } = openSinkSocket();
    const gate = holdAssert();
    const sink = sinkFor(
      socket,
      { expiresAtMs: Date.now() + 60_000, lease: { isCurrent: () => true } },
      {
        assert: () => gate.promise,
        onDead: () => undefined,
      },
    );
    sink.send('€');
    sink.send('fill');
    expect(sink.bufferedBytes).toBe(7);
    sink.close(1013, 'slow');
    expect(sink.bufferedBytes).toBe(0);
    gate.resolve();
    await drainMicrotasks();
    expect(sent).toEqual([]);
  });

  it('stops checks and sends when authority expires during a held credential check', async () => {
    const { socket, sent } = openSinkSocket();
    const gate = holdAssert();
    let current = true;
    let checks = 0;
    const sink = sinkFor(
      socket,
      { expiresAtMs: Date.now() + 60_000, lease: { isCurrent: () => current } },
      {
        assert: () => {
          checks++;
          return gate.promise;
        },
        onDead: () => undefined,
      },
    );
    sink.send('order');
    sink.send('fill');
    current = false;
    gate.resolve();
    await drainMicrotasks();
    expect(sent).toEqual([]);
    expect(checks).toBe(1);
    expect(sink.bufferedBytes).toBe(0);
  });
});
