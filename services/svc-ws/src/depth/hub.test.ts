import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  applyDelta,
  bookFromSnapshot,
  type DepthBook,
  type DepthMessage,
  type DepthSnapshot,
  type WireLevel,
} from '@intafaced/market-data';
import { CLOSE_GOING_AWAY, DepthHub, type DepthSink } from './hub.js';
import type { DepthSource } from './source.js';
import { TradeHub } from '../trade/hub.js';
import { createWebSocketGateway } from '../ws/gateway.js';

const MARKET = 'BTC-PERP';

function snapshotOf(sequence: number, bids: readonly WireLevel[], asks: readonly WireLevel[]): DepthSnapshot {
  return { type: 'snapshot', marketId: MARKET, sequence, bids, asks };
}

function bookAt(sequence: number, offset: number): DepthSnapshot {
  const bids: WireLevel[] = Array.from({ length: 12 }, (_, i) => [
    (60_000 - i * 0.5 + offset * 0.1).toFixed(2),
    (1.25 + i * 0.15 + offset * 0.05).toFixed(4),
  ]);
  const asks: WireLevel[] = Array.from({ length: 12 }, (_, i) => [
    (60_005 + i * 0.5 + offset * 0.1).toFixed(2),
    (1.1 + i * 0.12 + offset * 0.04).toFixed(4),
  ]);
  return snapshotOf(sequence, bids, asks);
}

function makeSink() {
  const frames: string[] = [];
  const closed: Array<{ code: number; reason: string }> = [];
  const sink: DepthSink = {
    bufferedBytes: 0,
    send(frame) {
      frames.push(frame);
    },
    close(code, reason) {
      closed.push({ code, reason });
    },
  };
  return { sink, frames, closed };
}

function parseDepthMessage(raw: string): DepthMessage {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) throw new Error(`unexpected frame: ${raw}`);
  return parsed as DepthMessage;
}

function rebuild(frames: readonly string[]): DepthBook {
  let book: DepthBook | null = null;
  for (const raw of frames) {
    const msg = parseDepthMessage(raw);
    if (msg.type === 'snapshot') {
      book = bookFromSnapshot(msg);
      continue;
    }
    if (book === null) throw new Error('delta arrived before snapshot');
    const applied = applyDelta(book, msg);
    expect(applied.ok, `applyDelta failed: ${JSON.stringify(applied)}`).toBe(true);
    if (applied.ok) book = applied.book;
  }
  if (book === null) throw new Error('expected at least one frame');
  return book;
}

function makeHub(initial: DepthSnapshot, coalesceMs: number): DepthHub {
  const source: DepthSource = {
    markets: async () => [MARKET],
    snapshot: async () => initial,
  };
  return new DepthHub(source, {
    depthLimit: 50,
    highWaterBytes: 1_048_576,
    maxLagTicks: 20,
    maxConnections: 100,
    marketsRefreshMs: 30_000,
    coalesceMs,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('DepthHub burst coalescing', () => {
  // Catches: rapid book ticks spamming overwritten deltas over the wire instead of coalescing to leading + trailing frames, or losing exact final levels.
  it('emits leading tick at 0ms, coalesces a 10-tick burst into 2 frames matching the 10th book, and returns to 0ms after quiet', async () => {
    vi.useFakeTimers();
    const seed = bookAt(1, 0);
    const hub = makeHub(seed, 100);
    const sub = makeSink();
    const detach = hub.attach(MARKET, sub.sink);
    expect(detach).not.toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(sub.frames).toHaveLength(1);

    // Leading tick after quiet emits immediately at 0ms.
    hub.ingest(bookAt(2, 1));
    expect(sub.frames).toHaveLength(2);

    // Ticks 2..10 arrive inside the 100ms window — buffered, zero intermediate frames emitted.
    for (let i = 2; i <= 10; i += 1) {
      vi.advanceTimersByTime(8);
      hub.ingest(bookAt(1 + i, i));
    }
    expect(sub.frames).toHaveLength(2);

    // Remaining window elapses -> single trailing coalesced delta (seq 2 -> seq 11) emitted.
    vi.advanceTimersByTime(28);
    expect(sub.frames).toHaveLength(3);
    const burstFrames = sub.frames.slice(1);
    expect(burstFrames).toHaveLength(2);

    // Rebuilding with applyDelta matches the 10th burst snapshot to the last digit.
    const expected = bookFromSnapshot(bookAt(11, 10));
    expect(rebuild(sub.frames)).toEqual(expected);

    // After quiet cooldown expires (another 100ms with no ticks), no timers remain and next tick emits at 0ms.
    vi.advanceTimersByTime(100);
    expect(vi.getTimerCount()).toBe(0);
    hub.ingest(bookAt(12, 11));
    expect(sub.frames).toHaveLength(4);
    expect(rebuild(sub.frames)).toEqual(bookFromSnapshot(bookAt(12, 11)));

    detach?.();
    expect(vi.getTimerCount()).toBe(0);
  });

  // Catches: a new or resuming subscriber joining mid-burst hitting a sequence gap when the pending coalesced delta flushes.
  it('links mid-burst fresh and resuming subscribers cleanly with zero sequence gap', async () => {
    vi.useFakeTimers();
    const hub = makeHub(bookAt(1, 0), 100);
    const first = makeSink();
    const d1 = hub.attach(MARKET, first.sink);
    await vi.advanceTimersByTimeAsync(0);

    // Emit leading delta (1 -> 2), then buffer seq 3..6 inside cooldown.
    hub.ingest(bookAt(2, 1));
    hub.ingest(bookAt(3, 2));
    hub.ingest(bookAt(4, 3));

    // Fresh subscriber and resuming subscriber (since=1) join mid-burst.
    const joined = makeSink();
    const resumed = makeSink();
    const d2 = hub.attach(MARKET, joined.sink);
    const d3 = hub.attach(MARKET, resumed.sink, { since: 1 });
    await vi.advanceTimersByTimeAsync(0);

    // More ticks arrive before window closes.
    hub.ingest(bookAt(5, 4));
    hub.ingest(bookAt(6, 5));
    expect(joined.frames).toHaveLength(1);
    expect(resumed.frames).toHaveLength(1);

    // Cooldown flushes -> all three subscribers link cleanly to seq 6.
    vi.advanceTimersByTime(100);
    const expected = bookFromSnapshot(bookAt(6, 5));
    expect(rebuild(first.frames)).toEqual(expected);
    expect(rebuild(joined.frames)).toEqual(expected);
    const seedFrame = first.frames[0];
    expect(seedFrame).toBeDefined();
    expect(rebuild([seedFrame ?? '', ...resumed.frames])).toEqual(expected);

    d1?.();
    d2?.();
    d3?.();
  });

  // Catches: reverted levels inside a burst dropping the sequence-advancing delta, or a backwards sequence failing to clear pending coalescing state.
  it('emits an empty-level delta when levels revert inside the window, and repairs immediately on backwards sequence', async () => {
    vi.useFakeTimers();
    const base = snapshotOf(1, [['100', '1']], [['101', '1']]);
    const hub = makeHub(base, 100);
    const sub = makeSink();
    const detach = hub.attach(MARKET, sub.sink);
    await vi.advanceTimersByTimeAsync(0);

    // Leading tick moves bid to 2, then mid-window moves to 3 and reverts back to 2.
    hub.ingest(snapshotOf(2, [['100', '2']], [['101', '1']]));
    hub.ingest(snapshotOf(3, [['100', '3']], [['101', '1']]));
    hub.ingest(snapshotOf(4, [['100', '2']], [['101', '1']]));
    vi.advanceTimersByTime(100);

    const trailing = parseDepthMessage(sub.frames.at(-1) ?? '');
    expect(trailing).toEqual({ type: 'delta', marketId: MARKET, fromSequence: 2, sequence: 4, bids: [], asks: [] });
    expect(rebuild(sub.frames)).toEqual(bookFromSnapshot(snapshotOf(4, [['100', '2']], [['101', '1']])));

    // Backwards sequence while pending is buffered clears cooldown and immediately sends snapshot repair.
    hub.ingest(snapshotOf(5, [['100', '5']], [['101', '1']]));
    hub.ingest(snapshotOf(2, [['100', '9']], [['101', '1']]));
    const repaired = parseDepthMessage(sub.frames.at(-1) ?? '');
    expect(repaired.type).toBe('snapshot');
    expect(repaired.sequence).toBe(2);
    expect(vi.getTimerCount()).toBe(0);

    detach?.();
  });

  // Catches: dangling coalesce timers firing after market unavailable, last detach, or closeAll.
  it('clears coalesce timers on markEngineUnavailable, idle detach, and closeAll', async () => {
    vi.useFakeTimers();
    const hub = makeHub(bookAt(1, 0), 100);
    const sub = makeSink();
    const detach = hub.attach(MARKET, sub.sink);
    await vi.advanceTimersByTimeAsync(0);

    hub.ingest(bookAt(2, 1));
    hub.ingest(bookAt(3, 2));
    expect(vi.getTimerCount()).toBe(1);

    hub.markEngineUnavailable(MARKET);
    expect(vi.getTimerCount()).toBe(0);
    const countAfterUnavailable = sub.frames.length;
    vi.advanceTimersByTime(200);
    expect(sub.frames).toHaveLength(countAfterUnavailable);

    // Recovery emits immediately and arms cooldown; closeAll clears timer cleanly.
    hub.ingest(bookAt(4, 3));
    hub.ingest(bookAt(5, 4));
    expect(vi.getTimerCount()).toBe(1);
    hub.closeAll(CLOSE_GOING_AWAY, 'shutdown');
    expect(vi.getTimerCount()).toBe(0);

    detach?.();
  });

  // Catches: compressed WebSocket wire framing regressing or breaking LinkedDepth/applyDelta reconstruction over real permessage-deflate WS.
  it('cuts real permessage-deflate WS frame count and wire bytes on a 10-tick burst while preserving exact final book', async () => {
    async function runBurst(coalesceMs: number, expectedBurstFrames: number) {
      const server = http.createServer();
      let serverSocket: net.Socket | null = null;
      server.on('upgrade', (_req, socket) => {
        if (socket instanceof net.Socket) serverSocket = socket;
      });
      const hub = makeHub(bookAt(1, 0), coalesceMs);
      const tradeHub = new TradeHub({
        highWaterBytes: 1_048_576,
        maxLagTicks: 20,
        maxConnections: 100,
        recentLimit: 10,
        ensureKnownMarket: async () => true,
      });
      const gateway = createWebSocketGateway({
        server,
        hub,
        tradeHub,
        heartbeatMs: 30_000,
        log: { info: () => undefined, warn: () => undefined },
        enabled: () => true,
        compression: true,
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('expected tcp address');

      const ws = new WebSocket(`ws://127.0.0.1:${address.port}/stream?market=${MARKET}`, { perMessageDeflate: true });
      const frames: string[] = [];
      let burstStartBytes = 0;
      let burstWireBytes = 0;

      try {
        await new Promise<void>((resolve, reject) => {
          ws.once('error', reject);
          ws.on('message', (data) => {
            frames.push(String(data));
            if (frames.length === 1) {
              burstStartBytes = serverSocket?.bytesWritten ?? 0;
              for (let i = 1; i <= 10; i += 1) hub.ingest(bookAt(1 + i, i));
            }
            if (frames.length === 1 + expectedBurstFrames) {
              burstWireBytes = (serverSocket?.bytesWritten ?? 0) - burstStartBytes;
              resolve();
            }
          });
        });
        return { frames, burstWireBytes, rawBurstBytes: frames.slice(1).reduce((sum, f) => sum + Buffer.byteLength(f), 0) };
      } finally {
        ws.close();
        await gateway.close('test-done');
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }

    const uncoalesced = await runBurst(0, 10);
    const coalesced = await runBurst(25, 2);

    expect(uncoalesced.frames.slice(1)).toHaveLength(10);
    expect(coalesced.frames.slice(1)).toHaveLength(2);
    expect(coalesced.rawBurstBytes).toBeLessThan(uncoalesced.rawBurstBytes * 0.35);
    expect(coalesced.burstWireBytes).toBeGreaterThan(0);
    expect(coalesced.burstWireBytes).toBeLessThan(uncoalesced.burstWireBytes);

    const expected = bookFromSnapshot(bookAt(11, 10));
    expect(rebuild(uncoalesced.frames)).toEqual(expected);
    expect(rebuild(coalesced.frames)).toEqual(expected);
  });
});
