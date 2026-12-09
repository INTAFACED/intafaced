import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type DepthSnapshot } from '@intafaced/market-data';
import { DepthHub } from '../depth/hub.js';
import type { DepthSource } from '../depth/source.js';
import { TradeHub } from '../trade/hub.js';
import { CandleHub } from './candle-hub.js';
import type { MarketResolver } from './resolver.js';
import { MuxSession, type MuxSessionDeps, type MuxSocket } from './session.js';
import { TickerHub } from './ticker-hub.js';

const BTC = 'BTC-USDT';
const ETH = 'ETH-USDT';

function snapshot(sequence: number, marketId: string, bids: Array<[string, string]> = [['100', '1']]): DepthSnapshot {
  return { type: 'snapshot', marketId, sequence, bids, asks: [['101', '1']] };
}

class StubSource implements DepthSource {
  async markets(): Promise<readonly string[]> {
    return [BTC, ETH];
  }
  async snapshot(marketId: string): Promise<DepthSnapshot> {
    return snapshot(10, marketId);
  }
}

class FakeSocket implements MuxSocket {
  bufferedBytes = 0;
  readonly frames: any[] = [];
  closed: { code: number; reason: string } | null = null;
  send(frame: string): void {
    this.frames.push(JSON.parse(frame));
  }
  close(code: number, reason: string): void {
    this.closed = { code, reason };
  }
  /** Data frames for one channel/market, in order. */
  data(ch: string, market?: string): any[] {
    return this.frames.filter((f) => f.ch === ch && (market === undefined || f.market === market)).map((f) => f.data);
  }
  acks(): any[] {
    return this.frames.filter((f) => f.op === 'ack');
  }
  errors(): any[] {
    return this.frames.filter((f) => f.op === 'error');
  }
}

const SYMBOLS: Record<string, string> = { 'BTC/USDT': BTC, 'ETH/USDT': ETH };

function resolverOver(hub: DepthHub): MarketResolver {
  return {
    async resolve(input) {
      if (!input.includes('/') && (await hub.ensureKnownMarket(input))) {
        const symbol = Object.entries(SYMBOLS).find(([, id]) => id === input)?.[0] ?? null;
        return { id: input, symbol };
      }
      const id = SYMBOLS[input];
      return id ? { id, symbol: input } : null;
    },
  };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

interface Rig {
  depth: DepthHub;
  trades: TradeHub;
  tickers: TickerHub;
  candles: CandleHub;
  socket: FakeSocket;
  session: MuxSession;
  deps: MuxSessionDeps;
  clock: { now: number };
  send(op: unknown): Promise<void>;
}

function rig(overrides: Partial<MuxSessionDeps> = {}, hubMax = 50, source: DepthSource = new StubSource()): Rig {
  const depth = new DepthHub(source, {
    depthLimit: 50,
    highWaterBytes: 1000,
    maxLagTicks: 3,
    maxConnections: hubMax,
    muxMaxConnections: hubMax,
    marketsRefreshMs: 0,
  });
  const trades = new TradeHub({
    highWaterBytes: 1000,
    maxLagTicks: 3,
    maxConnections: hubMax,
    muxMaxConnections: hubMax,
    recentLimit: 10,
    ensureKnownMarket: (id) => depth.ensureKnownMarket(id),
  });
  const tickers = new TickerHub({ highWaterBytes: 1000, maxLagTicks: 3, maxConnections: hubMax, throttleMs: 1000 });
  const candles = new CandleHub({ highWaterBytes: 1000, maxLagTicks: 3, maxConnections: hubMax });
  const socket = new FakeSocket();
  const clock = { now: 1_000_000 };
  const deps: MuxSessionDeps = {
    depth,
    trades,
    tickers,
    candles,
    resolver: resolverOver(depth),
    maxSubscriptions: 10,
    maxOpsPerSecond: 100,
    highWaterBytes: 1000,
    log: { info: vi.fn(), warn: vi.fn() },
    clock: () => clock.now,
    ...overrides,
  };
  const session = new MuxSession(socket, deps);
  return {
    depth,
    trades,
    tickers,
    candles,
    socket,
    session,
    deps,
    clock,
    async send(op) {
      session.onMessage(typeof op === 'string' ? op : JSON.stringify(op));
      await settle();
    },
  };
}

let r: Rig;

beforeEach(async () => {
  r = rig();
  await r.depth.refreshMarkets();
  expect(r.session.start()).toBe(true);
});

describe('unknown message types (DV-websocket-01, J-developer-09 #3)', () => {
  it('are ignored: no answer, the connection stays open, and the next request is answered', async () => {
    await r.send({ op: 'launch', id: 'x-1', channels: [{}] });
    await r.send({ op: 'hello' });
    expect(r.socket.frames).toEqual([]);
    expect(r.socket.closed).toBeNull();
    await r.send({ op: 'subscribe', id: 'after', channels: [{ ch: 'ticker' }] });
    expect(r.socket.acks()).toEqual([expect.objectContaining({ op: 'ack', id: 'after' })]);
  });

  it('still cost one operation each, so a flood of them is closed like any other', async () => {
    const tight = rig({ maxOpsPerSecond: 2 });
    tight.session.start();
    tight.session.onMessage(JSON.stringify({ op: 'noise' }));
    tight.session.onMessage(JSON.stringify({ op: 'noise' }));
    expect(tight.socket.closed).toBeNull();
    tight.session.onMessage(JSON.stringify({ op: 'noise' }));
    expect(tight.socket.closed).toMatchObject({ code: 1008 });
    expect(tight.socket.frames).toEqual([]);
  });
});

describe('server times on answers (DV-websocket-01, J-developer-09 #3)', () => {
  it('an ack echoes the request id and carries when the frame arrived and when the answer left, in epoch ms', async () => {
    const slow = rig({
      resolver: {
        async resolve(input) {
          // Resolving the market takes 250 ms of server time: the ack's out time must be after its in time.
          slow.clock.now += 250;
          return input === BTC ? { id: BTC, symbol: 'BTC/USDT' } : null;
        },
      },
    });
    await slow.depth.refreshMarkets();
    expect(slow.session.start()).toBe(true);
    const arrived = slow.clock.now;
    await slow.send({ op: 'subscribe', id: 'req-7', channels: [{ ch: 'book', market: BTC }] });
    const [ack] = slow.socket.acks();
    expect(ack).toMatchObject({ op: 'ack', for: 'subscribe', id: 'req-7' });
    expect(ack.receivedAt).toBe(arrived);
    expect(ack.sentAt).toBe(arrived + 250);
  });

  it('a refused frame carries the server times too, so a client can time every answer', async () => {
    const at = r.clock.now;
    await r.send({ op: 'subscribe', id: 'bad-1', channels: 'book' });
    expect(r.socket.errors()).toEqual([
      expect.objectContaining({
        op: 'error',
        code: 'bad_request',
        id: 'bad-1',
        receivedAt: at,
        sentAt: at,
      }),
    ]);
  });

  it('the times are integers, never fractions', async () => {
    r.clock.now += 0.75;
    await r.send({ op: 'subscribe', id: 'n', channels: [{ ch: 'ticker' }] });
    const [ack] = r.socket.acks();
    expect(Number.isInteger(ack.receivedAt)).toBe(true);
    expect(Number.isInteger(ack.sentAt)).toBe(true);
  });
});
