import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { DepthSnapshot, WireLevel } from '@intafaced/market-data';
import { DepthHub } from './depth/hub.js';
import type { DepthSource } from './depth/source.js';
import { CandleHub, type WireCandle } from './mux/candle-hub.js';
import { createMuxGateway } from './mux/gateway.js';
import type { ChannelSpec } from './mux/protocol.js';
import { HubMarketResolver } from './mux/resolver.js';
import type { MarketDirectory } from './mux/sources.js';
import { TickerHub, type TickerRow } from './mux/ticker-hub.js';
import { PrivateOrderHub } from './private/hub.js';
import { registerRoutes } from './routes.js';
import { TradeHub } from './trade/hub.js';
import { createWebSocketGateway } from './ws/gateway.js';

const BTC = 'BTC-USDT';
const DEPTH_LEVELS = 50;
const INITIAL_TRADES = 50;
const TICKER_MARKETS = 24;
const BURST_DEPTH_DELTAS = 20;
const BURST_TRADES = 20;
const BURST_TICKER_TICKS = 10;
const BURST_CANDLE_TICKS = 5;
const RESUME_DELTAS = 5;

type BookChannelSpec = Extract<ChannelSpec, { ch: 'book' }>;
type TradesChannelSpec = Extract<ChannelSpec, { ch: 'trades' }>;
type CandlesChannelSpec = Extract<ChannelSpec, { ch: 'candles' }>;
type TickerChannelSpec = Extract<ChannelSpec, { ch: 'ticker' }>;

const MUX_BOOK_SPEC = { ch: 'book', market: BTC } satisfies Required<BookChannelSpec>;
const MUX_TRADES_SPEC = { ch: 'trades', market: BTC } satisfies Required<TradesChannelSpec>;
const MUX_CANDLES_SPEC = { ch: 'candles', market: BTC, interval: '5m' } satisfies Required<CandlesChannelSpec>;
const MUX_TICKER_ALL_SPEC = { ch: 'ticker' } satisfies Required<Omit<TickerChannelSpec, 'market'>>;
const MUX_TICKER_ONE_SPEC = { ch: 'ticker', market: BTC } satisfies Required<TickerChannelSpec>;

interface TransferMeasurement {
  readonly scenario: string;
  readonly mode: 'compressed' | 'uncompressed';
  readonly transport: 'http' | 'ws';
  readonly rxWireBytes: number;
  readonly txWireBytes: number;
  readonly totalWireBytes: number;
  readonly decodedBytes: number;
  readonly frames: number;
  readonly encoding: string;
  readonly elapsedMs: number;
  readonly errors: number;
}

interface TransferBudgetReport {
  readonly schemaVersion: 1;
  readonly measuredAt: string;
  readonly scenarios: readonly TransferMeasurement[];
  readonly totals: {
    readonly compressedWireBytes: number;
    readonly uncompressedWireBytes: number;
    readonly compressedDecodedBytes: number;
    readonly uncompressedDecodedBytes: number;
    readonly totalErrors: number;
    readonly totalFrames: number;
  };
}

const WIRE_CEILINGS: Readonly<Record<string, number>> = {
  'compressed:http.depthSnapshot': 950,
  'compressed:http.tradesSnapshot': 1_300,
  'compressed:http.streamsInventory': 750,
  'compressed:ws.muxColdOpen': 4_500,
  'compressed:ws.muxLiveBurst': 13_500,
  'compressed:ws.depthDeltaResume': 2_200,
  'uncompressed:http.depthSnapshot': 2_500,
  'uncompressed:http.tradesSnapshot': 9_000,
  'uncompressed:http.streamsInventory': 2_000,
  'uncompressed:ws.muxColdOpen': 21_000,
  'uncompressed:ws.muxLiveBurst': 92_000,
  'uncompressed:ws.depthDeltaResume': 6_500,
};

function makeDepthSnapshot(sequence: number, midOffset = 0): DepthSnapshot {
  const bids: WireLevel[] = [];
  const asks: WireLevel[] = [];
  for (let i = 0; i < DEPTH_LEVELS; i += 1) {
    const bidPrice = (60_000 + midOffset - i * 0.5).toFixed(2);
    const askPrice = (60_001 + midOffset + i * 0.5).toFixed(2);
    const qty = (1.25 + ((i + sequence) % 7) * 0.125).toFixed(4);
    bids.push([bidPrice, qty]);
    asks.push([askPrice, qty]);
  }
  return { type: 'snapshot', marketId: BTC, sequence, bids, asks } satisfies Required<DepthSnapshot>;
}

function makeTickerRows(tick: number): readonly TickerRow[] {
  const rows: TickerRow[] = [];
  for (let i = 0; i < TICKER_MARKETS; i += 1) {
    const market = i === 0 ? BTC : `MKT${String(i).padStart(2, '0')}-USDT`;
    const symbol = i === 0 ? 'BTC/USDT' : `MKT${String(i).padStart(2, '0')}/USDT`;
    const base = 100 + i * 25 + tick * 0.1;
    const row = {
      market,
      symbol,
      last: base.toFixed(2),
      change24h: (tick * 0.1).toFixed(2),
      changePct24h: '1.25',
      high: (base + 12).toFixed(2),
      low: (base - 9).toFixed(2),
      volume: (12_450 + tick * 17 + i * 100).toFixed(3),
      quoteVolume: (1_245_000 + tick * 1700 + i * 10_000).toFixed(2),
      bid: (base - 0.05).toFixed(2),
      ask: (base + 0.05).toFixed(2),
      spread: '0.10',
    } satisfies Required<TickerRow>;
    rows.push(row);
  }
  return rows;
}

function makeCandles(step: number, count: number): readonly WireCandle[] {
  const baseTs = 1_765_000_000_000;
  const out: WireCandle[] = [];
  for (let i = 0; i < count; i += 1) {
    const open = 60_000 + i * 2;
    const close = open + (step % 5) - 2;
    const candle = {
      t: baseTs + i * 300_000,
      o: open.toFixed(2),
      h: (Math.max(open, close) + 5).toFixed(2),
      l: (Math.min(open, close) - 5).toFixed(2),
      c: close.toFixed(2),
      v: (42.5 + step + i * 0.5).toFixed(3),
    } satisfies Required<WireCandle>;
    out.push(candle);
  }
  return out;
}

function decompressBody(encoded: Buffer, encoding: string | null): Buffer {
  if (encoded.byteLength === 0) return encoded;
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
      return zlib.gunzipSync(encoded);
    case 'br':
      return zlib.brotliDecompressSync(encoded);
    case 'deflate':
      return zlib.inflateSync(encoded);
    default:
      return encoded;
  }
}

function measureHttp(input: {
  readonly url: string;
  readonly acceptEncoding: string;
  readonly scenario: string;
  readonly mode: 'compressed' | 'uncompressed';
}): Promise<{ readonly measurement: TransferMeasurement; readonly parsed: unknown }> {
  return new Promise((resolve, reject) => {
    let rxBefore = 0;
    let txBefore = 0;
    const started = performance.now();
    const req = http.request(
      input.url,
      {
        method: 'GET',
        agent: false,
        headers: { 'accept-encoding': input.acceptEncoding, connection: 'close' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.once('error', reject);
        res.once('end', () => {
          const elapsedMs = Math.round((performance.now() - started) * 1000) / 1000;
          const encoded = Buffer.concat(chunks);
          const rawEnc = res.headers['content-encoding'];
          const encoding = Array.isArray(rawEnc) ? (rawEnc[0] ?? 'identity') : (rawEnc ?? 'identity');
          const decoded = decompressBody(encoded, encoding);
          const socket = res.socket ?? req.socket;
          const rxWireBytes = socket ? Math.max(0, socket.bytesRead - rxBefore) : encoded.byteLength;
          const txWireBytes = socket ? Math.max(0, socket.bytesWritten - txBefore) : 0;
          let parsed: unknown = null;
          let errors = res.statusCode === 200 ? 0 : 1;
          try {
            parsed = JSON.parse(decoded.toString('utf8'));
          } catch {
            errors += 1;
          }
          resolve({
            parsed,
            measurement: {
              scenario: input.scenario,
              mode: input.mode,
              transport: 'http',
              rxWireBytes,
              txWireBytes,
              totalWireBytes: rxWireBytes + txWireBytes,
              decodedBytes: decoded.byteLength,
              frames: 1,
              encoding,
              elapsedMs,
              errors,
            },
          });
        });
      },
    );
    req.on('socket', (socket) => {
      rxBefore = socket.bytesRead;
      txBefore = socket.bytesWritten;
    });
    req.once('error', reject);
    req.end();
  });
}

interface MeasuredWs {
  readonly ws: WebSocket;
  readonly frames: unknown[];
  readonly extensions: string;
  totals(): {
    readonly rxWireBytes: number;
    readonly txWireBytes: number;
    readonly decodedBytes: number;
    readonly frames: number;
    readonly errors: number;
  };
  until(predicate: () => boolean): Promise<void>;
  sendJson(payload: unknown): void;
  close(): Promise<void>;
}

function openMeasuredWs(input: { readonly url: string; readonly perMessageDeflate: boolean }): Promise<MeasuredWs> {
  return new Promise((resolve, reject) => {
    let tcpSocket: net.Socket | null = null;
    const frames: unknown[] = [];
    let decodedBytes = 0;
    let errors = 0;
    let extensions = 'none';
    const waiters: Array<{ readonly predicate: () => boolean; readonly done: () => void }> = [];

    const settle = () => {
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        const waiter = waiters[i];
        if (waiter && waiter.predicate()) {
          waiters.splice(i, 1);
          waiter.done();
        }
      }
    };

    const parsedUrl = new URL(input.url);
    const port = Number(parsedUrl.port || 80);
    const host = parsedUrl.hostname;
    const ws = new WebSocket(input.url, {
      perMessageDeflate: input.perMessageDeflate,
      createConnection: () => {
        const sock = net.connect({ host, port });
        tcpSocket = sock;
        return sock;
      },
    });

    ws.on('upgrade', (res) => {
      const ext = res.headers['sec-websocket-extensions'];
      extensions = typeof ext === 'string' && ext.length > 0 ? ext : 'none';
    });

    ws.on('message', (raw) => {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      decodedBytes += Buffer.byteLength(text, 'utf8');
      try {
        frames.push(JSON.parse(text));
      } catch {
        errors += 1;
      }
      settle();
    });

    ws.once('error', reject);
    ws.once('open', () => {
      resolve({
        ws,
        frames,
        extensions,
        totals() {
          return {
            rxWireBytes: tcpSocket?.bytesRead ?? 0,
            txWireBytes: tcpSocket?.bytesWritten ?? 0,
            decodedBytes,
            frames: frames.length,
            errors,
          };
        },
        until(predicate) {
          if (predicate()) return Promise.resolve();
          return new Promise<void>((done, fail) => {
            const onClose = () => fail(new Error('ws closed before expected frame arrived'));
            ws.once('close', onClose);
            waiters.push({
              predicate,
              done: () => {
                ws.off('close', onClose);
                done();
              },
            });
          });
        },
        sendJson(payload) {
          ws.send(JSON.stringify(payload));
        },
        close() {
          return new Promise<void>((done) => {
            if (ws.readyState === WebSocket.CLOSED) return done();
            ws.once('close', () => done());
            ws.close();
          });
        },
      });
    });
  });
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

describe('svc-ws HTTP + WebSocket transfer budget', () => {
  // Catches: unbounded HTTP/WS wire regressions or omitted Required<> channel opt-ins in svc-ws; types and unit tests alone do not measure real TCP RX+TX bytes across compressed and uncompressed transports.
  it('measures and bounds real HTTP and WebSocket RX+TX wire bytes across compressed and uncompressed modes', async () => {
    const log = { info: () => undefined, warn: () => undefined };
    const source: DepthSource = {
      markets: async () => [BTC],
      snapshot: async () => makeDepthSnapshot(100),
    };
    const directory: MarketDirectory = {
      refresh: async () => undefined,
      idForSymbol: (s) => (s === 'BTC/USDT' ? BTC : null),
      symbolFor: (id) => (id === BTC ? 'BTC/USDT' : null),
    };

    const scenarios: TransferMeasurement[] = [];

    for (const mode of ['compressed', 'uncompressed'] as const) {
      const app = Fastify({ logger: false });
      const hub = new DepthHub(source, {
        depthLimit: DEPTH_LEVELS,
        highWaterBytes: 2_000_000,
        maxLagTicks: 32,
        maxConnections: 16,
        muxMaxConnections: 16,
        marketsRefreshMs: 0,
      });
      const tradeHub = new TradeHub({
        highWaterBytes: 2_000_000,
        maxLagTicks: 32,
        maxConnections: 16,
        muxMaxConnections: 16,
        recentLimit: INITIAL_TRADES,
        ensureKnownMarket: (id) => hub.ensureKnownMarket(id),
      });
      const tickerHub = new TickerHub({
        highWaterBytes: 2_000_000,
        maxLagTicks: 32,
        maxConnections: 16,
        throttleMs: 0,
      });
      const candleHub = new CandleHub({
        highWaterBytes: 2_000_000,
        maxLagTicks: 32,
        maxConnections: 16,
      });
      const mux = createMuxGateway({
        session: {
          depth: hub,
          trades: tradeHub,
          tickers: tickerHub,
          candles: candleHub,
          resolver: new HubMarketResolver(hub, directory),
          maxSubscriptions: 16,
          maxOpsPerSecond: 100,
          highWaterBytes: 2_000_000,
          idleMs: 60_000,
          log,
        },
        maxConnections: 16,
        heartbeatMs: 60_000,
        log,
      });
      registerRoutes(app, {
        hub,
        tradeHub,
        privateHub: new PrivateOrderHub({ highWaterBytes: 2_000_000, maxLagTicks: 32, maxConnections: 8, maxConnectionsPerUser: 8 }),
        source,
        depthLimit: DEPTH_LEVELS,
        serviceName: 'svc-ws-transfer-budget',
        upstream: 'http://matching.invalid',
        enabled: () => true,
        tradesBus: () => true,
        privateBus: () => false,
        mux: { gateway: mux, tickerHub, candleHub },
      });

      await app.listen({ host: '127.0.0.1', port: 0 });
      const addr = app.server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      expect(port).toBeGreaterThan(0);

      const gateway = createWebSocketGateway({
        server: app.server,
        hub,
        tradeHub,
        heartbeatMs: 60_000,
        log,
        enabled: () => true,
        mux,
      });

      const noopSink = { bufferedBytes: 0, send: () => undefined, close: () => undefined };
      const keepBookWarm = hub.attach(BTC, noopSink);
      const keepTapeWarm = tradeHub.attach(BTC, noopSink);
      try {
        await hub.refreshMarkets();
        hub.ingest(makeDepthSnapshot(100));
        for (let i = 1; i <= INITIAL_TRADES; i += 1) {
          tradeHub.ingest({
            marketId: BTC,
            price: (60_000 + (i % 9) * 0.5).toFixed(2),
            qty: (0.1 + (i % 5) * 0.05).toFixed(4),
            sequence: i,
            ts: new Date(1_765_000_000_000 + i * 1_000).toISOString(),
            takerSide: i % 2 === 0 ? 'buy' : 'sell',
          });
        }

        const httpBase = `http://127.0.0.1:${port}`;
        const wsBase = `ws://127.0.0.1:${port}`;
        const acceptEncoding = mode === 'compressed' ? 'gzip' : 'identity';
        const perMessageDeflate = mode === 'compressed';

        const warmup = await measureHttp({
          url: `${httpBase}/health`,
          acceptEncoding,
          scenario: 'http.warmup',
          mode,
        });
        expect(warmup.measurement.errors).toBe(0);

        const depthRes = await measureHttp({
          url: `${httpBase}/markets/${BTC}/depth`,
          acceptEncoding,
          scenario: 'http.depthSnapshot',
          mode,
        });
        expect(depthRes.measurement.errors).toBe(0);
        expect(isObjectRecord(depthRes.parsed) && Array.isArray(depthRes.parsed.bids) ? depthRes.parsed.bids.length : 0).toBe(DEPTH_LEVELS);
        scenarios.push(depthRes.measurement);

        const tradesRes = await measureHttp({
          url: `${httpBase}/markets/${BTC}/trades`,
          acceptEncoding,
          scenario: 'http.tradesSnapshot',
          mode,
        });
        expect(tradesRes.measurement.errors).toBe(0);
        expect(isObjectRecord(tradesRes.parsed) && Array.isArray(tradesRes.parsed.trades) ? tradesRes.parsed.trades.length : 0).toBe(
          INITIAL_TRADES,
        );
        scenarios.push(tradesRes.measurement);

        const streamsRes = await measureHttp({
          url: `${httpBase}/streams`,
          acceptEncoding,
          scenario: 'http.streamsInventory',
          mode,
        });
        expect(streamsRes.measurement.errors).toBe(0);
        scenarios.push(streamsRes.measurement);

        const coldStart = performance.now();
        const client = await openMeasuredWs({ url: `${wsBase}/stream`, perMessageDeflate });
        try {
          expect(MUX_TICKER_ONE_SPEC.market).toBe(BTC);
          client.sendJson({
            op: 'subscribe',
            id: 'open-1',
            channels: [MUX_BOOK_SPEC, MUX_TRADES_SPEC, MUX_TICKER_ALL_SPEC, MUX_CANDLES_SPEC],
          });
          await client.until(() => client.frames.some((f) => isObjectRecord(f) && f.op === 'ack' && f.id === 'open-1'));
          tickerHub.ingest(makeTickerRows(1), 1_765_000_001_000);
          candleHub.ingest(BTC, '5m', makeCandles(1, 2), 1_765_000_001_000);
          await client.until(
            () =>
              client.frames.some((f) => isObjectRecord(f) && f.ch === 'book') &&
              client.frames.filter((f) => isObjectRecord(f) && f.ch === 'trades').length >= INITIAL_TRADES &&
              client.frames.some((f) => isObjectRecord(f) && f.ch === 'ticker') &&
              client.frames.filter((f) => isObjectRecord(f) && f.ch === 'candles').length >= 2,
          );
          const coldTotals = client.totals();
          const coldElapsed = Math.round((performance.now() - coldStart) * 1000) / 1000;
          expect(coldTotals.errors).toBe(0);
          scenarios.push({
            scenario: 'ws.muxColdOpen',
            mode,
            transport: 'ws',
            rxWireBytes: coldTotals.rxWireBytes,
            txWireBytes: coldTotals.txWireBytes,
            totalWireBytes: coldTotals.rxWireBytes + coldTotals.txWireBytes,
            decodedBytes: coldTotals.decodedBytes,
            frames: coldTotals.frames,
            encoding: client.extensions,
            elapsedMs: coldElapsed,
            errors: coldTotals.errors,
          });

          const burstStart = performance.now();
          const beforeBurst = client.totals();
          for (let i = 1; i <= BURST_DEPTH_DELTAS; i += 1) {
            hub.ingest(makeDepthSnapshot(100 + i, i * 0.5));
          }
          for (let i = 1; i <= BURST_TRADES; i += 1) {
            tradeHub.ingest({
              marketId: BTC,
              price: (60_010 + i * 0.25).toFixed(2),
              qty: (0.25 + (i % 4) * 0.1).toFixed(4),
              sequence: INITIAL_TRADES + i,
              ts: new Date(1_765_000_100_000 + i * 250).toISOString(),
              takerSide: i % 2 === 0 ? 'buy' : 'sell',
            });
          }
          for (let i = 1; i <= BURST_TICKER_TICKS; i += 1) {
            tickerHub.ingest(makeTickerRows(1 + i), 1_765_000_200_000 + i * 1_000);
          }
          for (let i = 1; i <= BURST_CANDLE_TICKS; i += 1) {
            candleHub.ingest(BTC, '5m', makeCandles(1 + i, 2), 1_765_000_300_000 + i * 1_000);
          }
          const finalDepthSeq = 100 + BURST_DEPTH_DELTAS;
          const finalTradeSeq = INITIAL_TRADES + BURST_TRADES;
          await client.until(() => {
            const hasDepth = client.frames.some(
              (f) => isObjectRecord(f) && f.ch === 'book' && isObjectRecord(f.data) && f.data.sequence === finalDepthSeq,
            );
            const hasTrade = client.frames.some(
              (f) => isObjectRecord(f) && f.ch === 'trades' && isObjectRecord(f.data) && f.data.sequence === finalTradeSeq,
            );
            const tickerFrames = client.frames.filter((f) => isObjectRecord(f) && f.ch === 'ticker').length;
            const candleFrames = client.frames.filter((f) => isObjectRecord(f) && f.ch === 'candles').length;
            return hasDepth && hasTrade && tickerFrames >= 1 + BURST_TICKER_TICKS && candleFrames >= 2 + BURST_CANDLE_TICKS * 2;
          });
          const afterBurst = client.totals();
          const burstElapsed = Math.round((performance.now() - burstStart) * 1000) / 1000;
          const burstRx = Math.max(0, afterBurst.rxWireBytes - beforeBurst.rxWireBytes);
          const burstTx = Math.max(0, afterBurst.txWireBytes - beforeBurst.txWireBytes);
          scenarios.push({
            scenario: 'ws.muxLiveBurst',
            mode,
            transport: 'ws',
            rxWireBytes: burstRx,
            txWireBytes: burstTx,
            totalWireBytes: burstRx + burstTx,
            decodedBytes: Math.max(0, afterBurst.decodedBytes - beforeBurst.decodedBytes),
            frames: Math.max(0, afterBurst.frames - beforeBurst.frames),
            encoding: client.extensions,
            elapsedMs: burstElapsed,
            errors: afterBurst.errors - beforeBurst.errors,
          });
        } finally {
          await client.close();
        }

        const resumeSince = 100 + BURST_DEPTH_DELTAS;
        for (let i = 1; i <= RESUME_DELTAS; i += 1) {
          hub.ingest(makeDepthSnapshot(resumeSince + i, (BURST_DEPTH_DELTAS + i) * 0.5));
        }
        const resumeStart = performance.now();
        const resumeClient = await openMeasuredWs({
          url: `${wsBase}/stream?market=${BTC}&channel=depth&since=${resumeSince}`,
          perMessageDeflate,
        });
        try {
          const targetSeq = resumeSince + RESUME_DELTAS;
          await resumeClient.until(() => resumeClient.frames.some((f) => isObjectRecord(f) && f.sequence === targetSeq));
          const hasSnapshot = resumeClient.frames.some((f) => isObjectRecord(f) && f.type === 'snapshot');
          expect(hasSnapshot).toBe(false);
          const resumeTotals = resumeClient.totals();
          const resumeElapsed = Math.round((performance.now() - resumeStart) * 1000) / 1000;
          expect(resumeTotals.errors).toBe(0);
          scenarios.push({
            scenario: 'ws.depthDeltaResume',
            mode,
            transport: 'ws',
            rxWireBytes: resumeTotals.rxWireBytes,
            txWireBytes: resumeTotals.txWireBytes,
            totalWireBytes: resumeTotals.rxWireBytes + resumeTotals.txWireBytes,
            decodedBytes: resumeTotals.decodedBytes,
            frames: resumeTotals.frames,
            encoding: resumeClient.extensions,
            elapsedMs: resumeElapsed,
            errors: resumeTotals.errors,
          });
        } finally {
          await resumeClient.close();
        }
      } finally {
        keepBookWarm?.();
        keepTapeWarm?.();
        await gateway.close('transfer-budget-done');
        await app.close();
      }
    }

    const sum = (mode: 'compressed' | 'uncompressed', key: 'totalWireBytes' | 'decodedBytes') =>
      scenarios.filter((s) => s.mode === mode).reduce((acc, s) => acc + s[key], 0);
    const report: TransferBudgetReport = {
      schemaVersion: 1,
      measuredAt: new Date().toISOString(),
      scenarios,
      totals: {
        compressedWireBytes: sum('compressed', 'totalWireBytes'),
        uncompressedWireBytes: sum('uncompressed', 'totalWireBytes'),
        compressedDecodedBytes: sum('compressed', 'decodedBytes'),
        uncompressedDecodedBytes: sum('uncompressed', 'decodedBytes'),
        totalErrors: scenarios.reduce((acc, s) => acc + s.errors, 0),
        totalFrames: scenarios.reduce((acc, s) => acc + s.frames, 0),
      },
    };

    const resultPath = process.env.INTAFACED_WIRE_BENCH_RESULT_PATH;
    if (resultPath) {
      fs.mkdirSync(path.dirname(resultPath), { recursive: true });
      fs.writeFileSync(resultPath, `${JSON.stringify(report, null, 2)}\n`);
    }

    expect(report.totals.totalErrors).toBe(0);
    expect(report.totals.compressedDecodedBytes).toBe(report.totals.uncompressedDecodedBytes);
    for (const entry of scenarios) {
      if (entry.mode === 'compressed') {
        expect(entry.encoding).toContain(entry.transport === 'http' ? 'gzip' : 'permessage-deflate');
      } else {
        expect(entry.encoding).toBe(entry.transport === 'http' ? 'identity' : 'none');
      }
      const ceiling = WIRE_CEILINGS[`${entry.mode}:${entry.scenario}`];
      expect(ceiling, `missing wire ceiling for ${entry.mode}:${entry.scenario}`).toBeDefined();
      expect(
        entry.totalWireBytes,
        `${entry.mode}:${entry.scenario} wire bytes ${entry.totalWireBytes} exceeded ceiling ${ceiling}`,
      ).toBeLessThanOrEqual(ceiling ?? 0);
    }
  });
});
