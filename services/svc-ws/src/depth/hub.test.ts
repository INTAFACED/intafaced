import { describe, expect, it } from 'vitest';
import {
  applyDelta,
  bookFromSnapshot,
  type DepthBook,
  type DepthMessage,
  type DepthSnapshot,
  type WireLevel,
} from '@intafaced/market-data';
import { DEPTH_MARKET_HALTED, type DepthMatchingTradingCode } from '../matching-trading.js';
import { CLOSE_POLICY, DepthHub, type DepthHubOptions, type DepthSink } from './hub.js';
import type { DepthSource } from './source.js';

const MARKET = 'BTC-USDT';
const OTHER = 'ETH-USDT';

function snapshot(
  sequence: number,
  bids: WireLevel[] = [['100', '1']],
  asks: WireLevel[] = [['101', '1']],
  marketId = MARKET,
): DepthSnapshot {
  return { type: 'snapshot', marketId, sequence, bids, asks };
}

class FakeSink implements DepthSink {
  readonly frames: string[] = [];
  closed: { code: number; reason: string } | null = null;
  bufferedBytes = 0;
  broken = false;

  send(frame: string): void {
    if (this.broken) throw new Error('EPIPE');
    this.frames.push(frame);
  }

  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }

  messages(): DepthMessage[] {
    return this.frames
      .map((f) => JSON.parse(f) as { type?: string })
      .filter((m): m is DepthMessage => m.type === 'snapshot' || m.type === 'delta');
  }
}

class FakeSource implements DepthSource {
  readonly marketList: string[];
  readonly current = new Map<string, DepthSnapshot>();
  readonly snapshotCalls: string[] = [];
  marketCalls = 0;
  failMarkets: Error | null = null;
  failSnapshot: Error | null = null;
  pendingSnapshots = new Map<string, Promise<DepthSnapshot>>();
  marketsGate: Promise<void> | null = null;
  tradingStatus: DepthMatchingTradingCode | null = null;

  constructor(marketList: string[]) {
    this.marketList = marketList;
  }

  async markets(): Promise<readonly string[]> {
    this.marketCalls += 1;
    if (this.failMarkets) throw this.failMarkets;
    if (this.marketsGate) await this.marketsGate;
    return this.marketList;
  }

  async snapshot(marketId: string): Promise<DepthSnapshot> {
    this.snapshotCalls.push(marketId);
    if (this.failSnapshot) throw this.failSnapshot;
    const pending = this.pendingSnapshots.get(marketId);
    if (pending) return pending;
    const s = this.current.get(marketId);
    if (!s) throw new Error(`no upstream book for ${marketId}`);
    return s;
  }

  trading(): DepthMatchingTradingCode | null {
    return this.tradingStatus;
  }
}

const settle = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));

function hubFor(source: FakeSource, overrides: Partial<DepthHubOptions> = {}) {
  return new DepthHub(source, {
    depthLimit: 50,
    highWaterBytes: 1_000,
    maxLagTicks: 3,
    maxConnections: 100,
    marketsRefreshMs: 0,
    ...overrides,
  });
}

function rebuild(sink: FakeSink): DepthBook | null {
  let book: DepthBook | null = null;

  for (const message of sink.messages()) {
    if (message.type === 'snapshot') {
      book = bookFromSnapshot(message);
      continue;
    }
    if (book === null) throw new Error('a delta arrived before any snapshot — the client has no book to apply it to');

    const result = applyDelta(book, message);
    if (!result.ok) throw new Error(`the client refused a delta: ${result.reason} (expected ${result.expected}, got ${result.got})`);
    book = result.book;
  }

  return book;
}

function canonical(book: DepthBook | null): string {
  if (!book) return '<none>';
  const side = (levels: DepthBook['bids']) =>
    [...levels.entries()]
      .map(([p, q]) => `${p}=${q}`)
      .sort()
      .join(',');
  return `${book.marketId}@${book.sequence} bids[${side(book.bids)}] asks[${side(book.asks)}]`;
}

describe('DepthHub — an unknown market never reaches svc-matching', () => {
  it('refreshes on a miss at most once per window when the refresh window is non-zero', async () => {
    let now = 1_000;
    const source = new FakeSource([MARKET]);
    source.current.set(MARKET, snapshot(10));
    source.current.set(OTHER, snapshot(4, [['20', '1']], [['21', '1']], OTHER));
    const hub = hubFor(source, {
      marketsRefreshMs: 30_000,
      clock: () => now,
    });

    await hub.refreshMarkets();
    expect(hub.knownMarkets).toEqual([MARKET]);
    expect(source.marketCalls).toBe(1);

    source.marketList.push(OTHER);
    const accepted = new FakeSink();
    hub.attach(OTHER, accepted);
    await settle();

    expect(accepted.closed).toBeNull();
    expect(accepted.messages()[0]).toMatchObject({ type: 'snapshot', marketId: OTHER });
    expect(source.marketCalls).toBe(2);

    source.marketList.push('SECOND-LISTED');
    source.current.set('SECOND-LISTED', snapshot(2, [['3', '1']], [['4', '1']], 'SECOND-LISTED'));
    const second = new FakeSink();
    hub.attach('SECOND-LISTED', second);
    await settle();
    expect(second.closed).toBeNull();
    expect(second.messages()[0]).toMatchObject({ type: 'snapshot', marketId: 'SECOND-LISTED' });
    expect(source.marketCalls).toBe(3);

    const junk = new FakeSink();
    hub.attach('NOT-LISTED', junk);
    await settle();
    expect(junk.closed?.reason).toBe('ws.close.unknown_market');
    expect(source.marketCalls).toBe(4);

    const refused = new FakeSink();
    hub.attach('STILL-NOT-LISTED', refused);
    await settle();

    expect(refused.closed?.code).toBe(CLOSE_POLICY);
    expect(refused.closed?.reason).toBe('ws.close.unknown_market');
    expect(source.marketCalls).toBe(4);

    now += 30_000;
    source.marketList.push('LATER-LISTED');
    source.current.set('LATER-LISTED', snapshot(1, [['1', '1']], [['2', '1']], 'LATER-LISTED'));
    const later = new FakeSink();
    hub.attach('LATER-LISTED', later);
    await settle();

    expect(later.closed).toBeNull();
    expect(source.marketCalls).toBe(5);
  });
});

describe('DepthHub — book lifecycle', () => {
  it('does not restore a forgotten book when a poll ingests after the last watcher leaves', async () => {
    const source = new FakeSource([MARKET]);
    source.current.set(MARKET, snapshot(10, [['100', '1']], [['101', '1']]));
    const hub = hubFor(source);

    const first = new FakeSink();
    const detach = hub.attach(MARKET, first)!;
    await settle();
    expect(first.messages()[0]).toMatchObject({ type: 'snapshot', sequence: 10 });
    expect(hub.bookFor(MARKET)?.sequence).toBe(10);

    hub.ingest(snapshot(11, [['100', '2']], [['101', '1']]));
    expect(hub.bookFor(MARKET)?.sequence).toBe(11);
    expect(first.messages().at(-1)).toMatchObject({ type: 'delta', sequence: 11 });

    detach();
    expect(hub.bookFor(MARKET)).toBeUndefined();
    expect(hub.activeMarkets).toEqual([]);

    hub.ingest(snapshot(12, [['999', '7']], [['1000', '8']]));
    expect(hub.bookFor(MARKET)).toBeUndefined();

    source.current.set(MARKET, snapshot(20, [['50', '2']], [['51', '3']]));
    const next = new FakeSink();
    hub.attach(MARKET, next);
    await settle();

    expect(next.messages()[0]).toMatchObject({
      type: 'snapshot',
      marketId: MARKET,
      sequence: 20,
      bids: [['50', '2']],
      asks: [['51', '3']],
    });
    expect(next.messages().some((message) => message.sequence === 12)).toBe(false);
    expect(canonical(rebuild(next))).toBe(canonical(hub.bookFor(MARKET) ?? null));
  });

  it('does not restore a forgotten book when a halted poll ingests after the last watcher leaves', async () => {
    const source = new FakeSource([MARKET]);
    source.tradingStatus = DEPTH_MARKET_HALTED;
    source.current.set(MARKET, snapshot(10, [['100', '1']], [['101', '1']]));
    const hub = hubFor(source);

    const first = new FakeSink();
    const detach = hub.attach(MARKET, first)!;
    await settle();
    expect(hub.bookFor(MARKET)?.sequence).toBe(10);

    hub.noteMatchingTrading(MARKET, DEPTH_MARKET_HALTED);
    expect(hub.isMatchingNotTradable(MARKET)).toBe(true);
    hub.ingest(snapshot(11, [['100', '4']], [['101', '1']]));
    expect(hub.bookFor(MARKET)?.sequence).toBe(11);
    expect(first.messages().filter((message) => message.sequence === 11)).toEqual([]);

    detach();
    expect(hub.bookFor(MARKET)).toBeUndefined();

    hub.ingest(snapshot(12, [['888', '4']], [['889', '5']]));
    expect(hub.bookFor(MARKET)).toBeUndefined();
    expect(hub.isMatchingNotTradable(MARKET)).toBe(true);

    source.current.set(MARKET, snapshot(21, [['50', '2']], [['51', '4']]));
    const next = new FakeSink();
    hub.attach(MARKET, next);
    await settle();

    expect(hub.bookFor(MARKET)?.sequence).toBe(21);
    expect(next.messages()).toEqual([]);
    expect(next.frames.map((frame) => JSON.parse(frame))).toEqual([{ type: 'status', code: DEPTH_MARKET_HALTED, marketId: MARKET }]);
  });
});

describe('DepthHub — the listing decides, not the engine', () => {
  it('tells a subscriber who connects during an outage that matching is down when the book is already cached', async () => {
    const source = new FakeSource([MARKET]);
    source.current.set(MARKET, snapshot(10, [['100', '2']], [['101', '3']]));
    const hub = hubFor(source);

    const already = new FakeSink();
    hub.attach(MARKET, already);
    await settle();
    expect(already.messages()[0]).toMatchObject({ type: 'snapshot', marketId: MARKET, sequence: 10 });

    hub.markEngineUnavailable(MARKET);
    expect(hub.isEngineUnavailable(MARKET)).toBe(true);
    expect(hub.bookFor(MARKET)?.sequence).toBe(10);

    const late = new FakeSink();
    hub.attach(MARKET, late);
    await settle();

    expect(late.closed).toBeNull();
    expect(late.messages()).toEqual([]);
    expect(late.frames.map((f) => JSON.parse(f))).toEqual([{ type: 'status', code: 'depth.engine_unavailable', marketId: MARKET }]);
    expect(hub.bookFor(MARKET)?.sequence).toBe(10);
  });

  it('does not send the cached ladder when a halted market comes back before ingest and the engine is still down', async () => {
    const source = new FakeSource([MARKET]);
    source.current.set(MARKET, snapshot(10, [['100', '2']], [['101', '3']]));
    const hub = hubFor(source);

    const already = new FakeSink();
    hub.attach(MARKET, already);
    await settle();
    expect(already.messages()[0]).toMatchObject({ type: 'snapshot', marketId: MARKET, sequence: 10 });

    hub.noteMatchingTrading(MARKET, DEPTH_MARKET_HALTED);
    hub.markEngineUnavailable(MARKET);
    expect(hub.isEngineUnavailable(MARKET)).toBe(true);
    expect(hub.isMatchingNotTradable(MARKET)).toBe(true);
    expect(hub.bookFor(MARKET)?.sequence).toBe(10);

    const late = new FakeSink();
    hub.attach(MARKET, late);
    await settle();

    const framesBeforeResume = late.frames.length;
    hub.noteMatchingTrading(MARKET, null, true);

    expect(hub.isEngineUnavailable(MARKET)).toBe(true);
    expect(hub.bookFor(MARKET)?.sequence).toBe(10);
    expect(late.closed).toBeNull();
    expect(late.messages()).toEqual([]);
    expect(late.frames.slice(framesBeforeResume)).toEqual([]);
    expect(late.frames.map((f) => JSON.parse(f))).toEqual([{ type: 'status', code: 'depth.engine_unavailable', marketId: MARKET }]);
    expect(already.messages()).toEqual([expect.objectContaining({ type: 'snapshot', sequence: 10 })]);

    hub.ingest(snapshot(11, [['100', '4']], [['101', '3']]));

    expect(hub.isEngineUnavailable(MARKET)).toBe(false);
    expect(hub.bookFor(MARKET)?.sequence).toBe(11);
    expect(late.messages()).toEqual([expect.objectContaining({ type: 'snapshot', marketId: MARKET, sequence: 11 })]);
  });
});
