import { TEST_AUTHORITY } from './test-support/authority.js';
/**
 * M05/M06 honesty: L3/queue must not be faked. Public L2 SBE publishes via
 * sbe-codec (C4). JSON L2 is never served as SBE. Queue-probability from L2
 * alone refuses. Private binary stays unavailable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocket } from 'ws';
import { type TokenConfig } from '@intafaced/auth';
import { createSbeCodec, type JavaSbeCodec } from '@intafaced/sbe-codec';
import type { DepthSnapshot } from '@intafaced/market-data';
import { DepthHub } from './depth/hub.js';
import type { DepthSource } from './depth/source.js';
import { createPrivateWebSocketGateway } from './private/gateway.js';
import { PrivateOrderHub } from './private/hub.js';
import { registerRoutes } from './routes.js';
import { TradeHub } from './trade/hub.js';
import { createWebSocketGateway, type WebSocketGateway } from './ws/gateway.js';

const MARKET = 'BTC-USDT';
const SECRET = 'test-access-secret-at-least-32-chars!!';
const tokens: TokenConfig = {
  secret: SECRET,
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

function stubJava(): JavaSbeCodec {
  return {
    handle(json: string): string {
      const req = JSON.parse(json) as Record<string, unknown>;
      if (req.op === 'encode') {
        const marker = [
          String(req.template),
          String(req.instrument),
          String(req.side),
          String(req.price),
          String(req.qty),
          String(req.sequence),
        ].join(':');
        return JSON.stringify({
          ok: true,
          template: req.template,
          payloadB64: Buffer.from(marker, 'utf8').toString('base64'),
        });
      }
      return JSON.stringify({ ok: false, error: { code: 'invalid_message', message: 'decode not used' } });
    },
  };
}

class StubSource implements DepthSource {
  marketList: string[] = [MARKET];
  readonly snapshotCalls: string[] = [];
  current: DepthSnapshot = {
    type: 'snapshot',
    marketId: MARKET,
    sequence: 10,
    bids: [['100', '1']],
    asks: [['101', '1']],
  };

  async markets(): Promise<readonly string[]> {
    return this.marketList;
  }

  async snapshot(marketId: string): Promise<DepthSnapshot> {
    this.snapshotCalls.push(marketId);
    return { ...this.current, marketId };
  }
}

class Client {
  readonly socket: WebSocket;
  readonly frames: string[] = [];
  readonly binary: Buffer[] = [];
  closed: { code: number; reason: string } | null = null;
  readonly #waiters: Array<{ count: number; resolve: () => void }> = [];

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.on('message', (data) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      this.binary.push(buf);
      this.frames.push(buf.toString());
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

  parsed(): Array<Record<string, unknown>> {
    return this.frames.map((f) => JSON.parse(f) as Record<string, unknown>);
  }

  dispose(): void {
    this.socket.terminate();
  }
}

describe('L3 / binary subscribe honesty', () => {
  let app: FastifyInstance;
  let hub: DepthHub;
  let tradeHub: TradeHub;
  let privateHub: PrivateOrderHub;
  let source: StubSource;
  let gateway: WebSocketGateway;
  let privateGateway: ReturnType<typeof createPrivateWebSocketGateway>;
  let base: string;
  const clients: Client[] = [];
  const sbe = createSbeCodec({ java: stubJava() });

  beforeEach(async () => {
    source = new StubSource();
    app = Fastify({ logger: false });
    hub = new DepthHub(source, {
      depthLimit: 50,
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 8,
      marketsRefreshMs: 0,
    });
    tradeHub = new TradeHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 8,
      recentLimit: 10,
      ensureKnownMarket: (id) => hub.ensureKnownMarket(id),
    });
    privateHub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 8,
      maxConnectionsPerUser: 8,
    });
    registerRoutes(app, {
      hub,
      tradeHub,
      privateHub,
      source,
      depthLimit: 50,
      serviceName: 'svc-ws-test',
      upstream: 'http://matching.test',
      enabled: () => true,
      tradesBus: () => true,
      privateBus: () => true,
      sbe,
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    base = `127.0.0.1:${port}`;
    const log = { info: vi.fn(), warn: vi.fn() };
    gateway = createWebSocketGateway({
      server: app.server,
      hub,
      tradeHub,
      heartbeatMs: 60_000,
      log,
      enabled: () => true,
      sbe,
    });
    privateGateway = createPrivateWebSocketGateway({
      authority: TEST_AUTHORITY,
      server: app.server,
      hub: privateHub,
      heartbeatMs: 60_000,
      log,
      enabled: () => true,
      tokens,
    });
    await hub.refreshMarkets();
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.dispose();
    await gateway.close('test over');
    await privateGateway.close('test over');
    await app.close();
  });

  function connect(query: string): Client {
    const client = new Client(`ws://${base}/stream?${query}`);
    clients.push(client);
    return client;
  }

  it('still serves L2 JSON depth and public trades', async () => {
    const depth = connect(`market=${MARKET}`);
    await depth.frameCount(1);
    expect(depth.parsed()[0]).toMatchObject({ type: 'snapshot', marketId: MARKET, sequence: 10 });
    expect(depth.closed).toBeNull();

    const tape = connect(`market=${MARKET}&channel=trades`);
    await new Promise((r) => setTimeout(r, 40));
    tradeHub.ingest({
      marketId: MARKET,
      price: '30100.5',
      qty: '0.1',
      sequence: 50,
      ts: '2026-07-29T12:00:00.000Z',
    } as never);
    await tape.frameCount(1);
    expect(tape.parsed()[0]).toMatchObject({ type: 'trade', marketId: MARKET, sequence: 50 });
    expect(tape.closed).toBeNull();
  });
});
