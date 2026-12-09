import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  applyDelta,
  bookFromSnapshot,
  TRADE_PRINT_KIND_UNKNOWN,
  TRADE_PRINT_PUBLIC_KEYS,
  type DepthBook,
  type DepthMessage,
  type DepthSnapshot,
  type TradePrint,
} from '@intafaced/market-data';
import { DepthHub } from '../depth/hub.js';
import { type DepthSource } from '../depth/source.js';
import { PrivateOrderHub } from '../private/hub.js';
import { registerRoutes } from '../routes.js';
import { TradeHub } from '../trade/hub.js';
import { createWebSocketGateway, type WebSocketGateway } from './gateway.js';

/**
 * END TO END, OVER A REAL SOCKET.
 *
 * The hub tests prove the fan-out logic against a fake sink. These prove the
 * glue: that the query parameter is the whole subscription vocabulary, that an
 * unknown market never gets as far as a depth call, that inbound frames are
 * ignored rather than interpreted, and that a browser can rebuild the server's
 * book from the bytes that actually cross a TCP connection.
 */

const MARKET = 'BTC-USDT';

function snapshot(sequence: number, bids: Array<[string, string]> = [['100', '1']], marketId = MARKET): DepthSnapshot {
  return { type: 'snapshot', marketId, sequence, bids, asks: [['101', '1']] };
}

class StubSource implements DepthSource {
  marketList: string[] = [MARKET];
  readonly snapshotCalls: string[] = [];
  current: DepthSnapshot = snapshot(10);

  async markets(): Promise<readonly string[]> {
    return this.marketList;
  }

  async snapshot(marketId: string): Promise<DepthSnapshot> {
    this.snapshotCalls.push(marketId);
    return { ...this.current, marketId };
  }
}

/** Collects frames off a live socket and lets a test wait for the nth one. */
class Client {
  readonly socket: WebSocket;
  readonly frames: string[] = [];
  closed: { code: number; reason: string } | null = null;
  readonly #waiters: Array<{ count: number; resolve: () => void }> = [];

  constructor(url: string, headers?: Record<string, string>, opts?: { autoPong?: boolean }) {
    this.socket = new WebSocket(url, {
      ...(headers ? { headers } : {}),
      ...(opts?.autoPong === false ? { autoPong: false } : {}),
    });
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

  /** Resolves when `count` frames have arrived, or the socket closed. */
  async frameCount(count: number): Promise<void> {
    if (this.frames.length >= count || this.closed) return;
    await new Promise<void>((resolve) => this.#waiters.push({ count, resolve }));
  }

  async closure(): Promise<{ code: number; reason: string }> {
    if (this.closed) return this.closed;
    await new Promise<void>((resolve) => this.socket.once('close', () => resolve()));
    return this.closed!;
  }

  messages(): DepthMessage[] {
    return this.frames.map((f) => JSON.parse(f) as DepthMessage);
  }

  /** The book a browser would hold, from these frames alone. */
  book(): DepthBook | null {
    let book: DepthBook | null = null;
    for (const message of this.messages()) {
      if (message.type === 'snapshot') {
        book = bookFromSnapshot(message);
        continue;
      }
      if (!book) throw new Error('delta before snapshot');
      const result = applyDelta(book, message);
      if (!result.ok) throw new Error(`client refused a delta: ${result.reason}`);
      book = result.book;
    }
    return book;
  }

  dispose(): void {
    this.socket.terminate();
  }
}

const log = { info: vi.fn(), warn: vi.fn() };

describe('the websocket gateway, over a real socket', () => {
  let app: FastifyInstance;
  let hub: DepthHub;
  let tradeHub: TradeHub;
  let source: StubSource;
  let gateway: WebSocketGateway;
  let base: string;
  let enabled = true;
  const clients: Client[] = [];

  beforeEach(async () => {
    enabled = true;
    source = new StubSource();
    app = Fastify({ logger: false });
    hub = new DepthHub(source, {
      depthLimit: 50,
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 4,
      marketsRefreshMs: 0,
    });
    tradeHub = new TradeHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 4,
      recentLimit: 10,
      ensureKnownMarket: (id) => hub.ensureKnownMarket(id),
    });
    const privateHub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 4,
      maxConnectionsPerUser: 4,
    });
    registerRoutes(app, {
      hub,
      tradeHub,
      privateHub,
      source,
      depthLimit: 50,
      serviceName: 'svc-ws-test',
      upstream: 'http://matching.test',
      enabled: () => enabled,
      tradesBus: () => true,
      privateBus: () => false,
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    base = `127.0.0.1:${port}`;

    gateway = createWebSocketGateway({
      server: app.server,
      hub,
      tradeHub,
      heartbeatMs: 60_000,
      log,
      enabled: () => enabled,
    });
    await hub.refreshMarkets();
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.dispose();
    await gateway.close('test over');
    await app.close();
  });

  function connect(query: string, headers?: Record<string, string>, opts?: { autoPong?: boolean }): Client {
    const client = new Client(`ws://${base}/stream?${query}`, headers, opts);
    clients.push(client);
    return client;
  }

  it('streams public trade prints on channel=trades — no order/account ids, no invented side', async () => {
    const makerOrderId = '11111111-1111-1111-1111-111111111111';
    const takerOrderId = '22222222-2222-2222-2222-222222222222';
    const makerAccountId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const takerAccountId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

    // Open the tape first — unwatched markets do not pin a ring (W7 residual).
    const watching = tradeHub.connections;
    const client = connect(`market=${MARKET}&channel=trades`);
    // Wait until the hub holds the subscription: a print before that has no watcher and is dropped. A fixed 50 ms was not
    // always enough on a loaded runner, and the print never came (#6027). With a ring, a print held while the seat is
    // still opening is replayed to it.
    await vi.waitFor(() => expect(tradeHub.connections, 'the trades subscription never reached the hub').toBeGreaterThan(watching), {
      timeout: 4_000,
    });

    tradeHub.ingest({
      marketId: MARKET,
      makerOrderId,
      takerOrderId,
      price: '30100.5',
      qty: '0.1',
      sequence: 50,
      ts: '2026-07-29T12:00:00.000Z',
      // Residual: private / inventable fields must not cross the gateway wire.
      makerAccountId,
      takerAccountId,
      house: true,
      side: 'buy',
    } as never);

    await client.frameCount(1);

    const wire = client.frames[0]!;
    const print = JSON.parse(wire) as TradePrint;
    expect(Object.keys(print).sort()).toEqual([...TRADE_PRINT_PUBLIC_KEYS].sort());
    expect(print).toEqual({
      type: 'trade',
      marketId: MARKET,
      sequence: 50,
      price: '30100.5',
      quantity: '0.1',
      ts: '2026-07-29T12:00:00.000Z',
      kind: TRADE_PRINT_KIND_UNKNOWN,
    });
    expect(print).not.toHaveProperty('side');
    for (const secret of [
      makerOrderId,
      takerOrderId,
      makerAccountId,
      takerAccountId,
      'makerOrderId',
      'takerOrderId',
      'makerAccountId',
      'takerAccountId',
    ]) {
      expect(wire).not.toContain(secret);
    }
    expect(wire).not.toMatch(/"side"/);

    tradeHub.ingest({
      marketId: MARKET,
      price: '30101',
      qty: '0.2',
      sequence: 51,
      ts: '2026-07-29T12:00:01.000Z',
      side: 'sell',
    } as never);
    await client.frameCount(2);
    const live = JSON.parse(client.frames[1]!) as TradePrint;
    expect(live).toMatchObject({ type: 'trade', sequence: 51, quantity: '0.2' });
    expect(live).not.toHaveProperty('side');
    expect(Object.keys(live).sort()).toEqual([...TRADE_PRINT_PUBLIC_KEYS].sort());
  });
});
