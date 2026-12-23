import { describe, expect, it, vi } from 'vitest';
import { applyDelta, bookFromSnapshot, type DepthBook, type DepthDelta, type DepthSnapshot } from '@intafaced/market-data';
import { DepthHub, snapshotHasRestingDepth, toSnapshot, type DepthSink } from './hub.js';
import { DepthPoller } from './poller.js';
import type { DepthSource } from './source.js';
import type { VenueBookPush } from './venue-push.js';

const MARKET = 'BTC-USDT';
const OTHER = 'ETH-USDT';

const settle = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));

function snapshot(marketId: string, sequence: number): DepthSnapshot {
  return { type: 'snapshot', marketId, sequence, bids: [['100', '1']], asks: [['101', '1']] };
}

class RecordingSink implements DepthSink {
  readonly frames: string[] = [];
  bufferedBytes = 0;
  closed: { code: number; reason: string } | null = null;
  send(frame: string): void {
    this.frames.push(frame);
  }
  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }
}

class CountingSource implements DepthSource {
  readonly calls: string[] = [];
  readonly l3Calls: string[] = [];
  sequence = 10;
  failNext = false;
  failMarkets: Error | null = null;
  marketCalls = 0;

  async markets(): Promise<readonly string[]> {
    this.marketCalls += 1;
    if (this.failMarkets) throw this.failMarkets;
    return [MARKET, OTHER];
  }

  async snapshot(marketId: string): Promise<DepthSnapshot> {
    this.calls.push(marketId);
    if (this.failNext) {
      this.failNext = false;
      throw new Error('the source is unreachable');
    }
    return snapshot(marketId, (this.sequence += 1));
  }
}

const log = { info: vi.fn(), warn: vi.fn() };

function rig() {
  const source = new CountingSource();
  const hub = new DepthHub(source, {
    depthLimit: 50,
    highWaterBytes: 1_000,
    maxLagTicks: 5,
    maxConnections: 10,
    marketsRefreshMs: 0,
  });
  const poller = new DepthPoller(source, hub, { intervalMs: 1_000, depthLimit: 50, marketsRefreshMs: 30_000 }, log);
  return { source, hub, poller };
}

describe('DepthPoller', () => {
  it('keeps serving the last good book when one poll fails', async () => {
    const { source, hub, poller } = rig();
    const sink = new RecordingSink();
    hub.attach(MARKET, sink);
    await settle();

    const lastGood = JSON.parse(sink.frames.at(-1)!) as DepthSnapshot;
    expect(lastGood.type).toBe('snapshot');
    expect(snapshotHasRestingDepth(lastGood)).toBe(true);
    const proven = bookFromSnapshot(lastGood);

    source.failNext = true;
    const beforeFail = sink.frames.length;
    await poller.tick();

    expect(hub.connections).toBe(1);
    expect(hub.matchingAvailable).toBe(false);
    expect(log.warn).toHaveBeenCalled();
    const failFrames = sink.frames.slice(beforeFail).map((frame) => JSON.parse(frame) as { type?: string });
    expect(failFrames).toEqual([{ type: 'status', code: 'depth.engine_unavailable', marketId: MARKET }]);
    const held = hub.bookFor(MARKET);
    expect(held).toBeDefined();
    expect(snapshotHasRestingDepth(toSnapshot(held!))).toBe(true);
    expect(toSnapshot(held!)).toEqual(toSnapshot(proven));

    const beforeRecovery = sink.frames.length;
    await poller.tick();

    const served = sink.frames
      .slice(beforeRecovery)
      .map((frame) => JSON.parse(frame) as DepthSnapshot | DepthDelta)
      .filter((frame): frame is DepthSnapshot | DepthDelta => frame.type === 'snapshot' || frame.type === 'delta');
    expect(served).toHaveLength(1);
    const frame = served[0]!;
    let next: DepthBook;
    if (frame.type === 'snapshot') {
      next = bookFromSnapshot(frame);
    } else {
      const applied = applyDelta(proven, frame);
      expect(applied.ok).toBe(true);
      if (!applied.ok) throw new Error(`recovery delta refused: ${applied.reason}`);
      next = applied.book;
    }
    const nextWire = toSnapshot(next);
    const provenWire = toSnapshot(proven);
    expect(snapshotHasRestingDepth(nextWire)).toBe(true);
    expect(nextWire.bids).toEqual(provenWire.bids);
    expect(nextWire.asks).toEqual(provenWire.asks);
    const after = hub.bookFor(MARKET);
    expect(after).toBeDefined();
    expect(toSnapshot(after!)).toEqual(nextWire);
  });

  it('does not turn a refresh window of 0 into a timer that calls refreshMarkets', async () => {
    vi.useFakeTimers();
    const intervals = vi.spyOn(globalThis, 'setInterval');
    const source = new CountingSource();
    const hub = new DepthHub(source, {
      depthLimit: 50,
      highWaterBytes: 1_000,
      maxLagTicks: 5,
      maxConnections: 10,
      marketsRefreshMs: 0,
    });
    const poller = new DepthPoller(source, hub, { intervalMs: 60_000, depthLimit: 50, marketsRefreshMs: 0 }, log);
    try {
      poller.start();
      expect(intervals.mock.calls.map((call) => call[1])).toEqual([60_000]);
      await vi.advanceTimersByTimeAsync(50);
      expect(source.marketCalls).toBe(0);
    } finally {
      poller.stop();
      intervals.mockRestore();
      vi.useRealTimers();
    }
  });

  it('schedules refreshMarkets when the refresh window is positive', async () => {
    vi.useFakeTimers();
    const intervals = vi.spyOn(globalThis, 'setInterval');
    const source = new CountingSource();
    const hub = new DepthHub(source, {
      depthLimit: 50,
      highWaterBytes: 1_000,
      maxLagTicks: 5,
      maxConnections: 10,
      marketsRefreshMs: 1_000,
    });
    const poller = new DepthPoller(source, hub, { intervalMs: 60_000, depthLimit: 50, marketsRefreshMs: 1_000 }, log);
    try {
      poller.start();
      expect(intervals.mock.calls.map((call) => call[1])).toEqual([60_000, 1_000]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(source.marketCalls).toBe(1);
    } finally {
      poller.stop();
      intervals.mockRestore();
      vi.useRealTimers();
    }
  });

  it('skips redundant ingest on unchanged push snapshots while still repairing drained lagging sinks and evicting stuck sinks', async () => {
    const source = new CountingSource();
    const hub = new DepthHub(source, {
      depthLimit: 50,
      highWaterBytes: 1_000,
      maxLagTicks: 3,
      maxConnections: 10,
      marketsRefreshMs: 0,
    });
    const pushedSnap = snapshot(MARKET, 50);
    const books: Pick<VenueBookPush, 'want' | 'mode' | 'last' | 'stop'> = {
      want: vi.fn(),
      mode: () => 'push',
      last: () => pushedSnap,
      stop: vi.fn(),
    };
    const poller = new DepthPoller(source, hub, { intervalMs: 1_000, depthLimit: 50, marketsRefreshMs: 0, push: { books } }, log);

    const healthy = new RecordingSink();
    const drained = new RecordingSink();
    const stuck = new RecordingSink();
    hub.attach(MARKET, healthy);
    hub.attach(MARKET, drained);
    hub.attach(MARKET, stuck);
    await settle();

    poller.pushed(pushedSnap);
    const ingestSpy = vi.spyOn(hub, 'ingest');

    // Healthy unchanged tick skips hub.ingest completely
    await poller.tick();
    expect(ingestSpy).not.toHaveBeenCalled();

    // Deferred resync on over-high-water sink must still repair once drained on unchanged push tick
    drained.bufferedBytes = 5_000;
    expect(hub.resync(drained)).toBe('deferred');
    const framesBeforeDrain = drained.frames.length;
    drained.bufferedBytes = 0;

    // Stuck over-high-water sink must still advance lagTicks and be evicted after maxLagTicks unchanged push ticks
    stuck.bufferedBytes = 5_000;
    await poller.tick();
    expect(ingestSpy).not.toHaveBeenCalled();
    expect(drained.frames.length).toBe(framesBeforeDrain + 1);
    const repaired = drained.frames.at(-1);
    expect(repaired).toBeDefined();
    if (repaired !== undefined) expect(JSON.parse(repaired)).toMatchObject({ type: 'snapshot', sequence: 50 });
    expect(stuck.closed).toBeNull();

    await poller.tick();
    expect(stuck.closed).toBeNull();
    await poller.tick();
    expect(stuck.closed?.code).toBe(1013);
  });
});
