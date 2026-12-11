import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocketLike } from '../../../shared/live-socket';
import { createLiveMarket, type LiveUpdate } from './live-market';

/**
 * Unit card — the desk's market data on one live socket
 *
 * 1. Promise: every panel's live book and candles ride one socket per tab to svc-ws's multiplexed door, whatever number
 *    of panels and markets; each channel is subscribed once; a dropped socket, a refusal, an unavailable book or a gap
 *    tells the panels `down` (so they poll again), and the next snapshot brings them back.
 * 2. Break: each panel read the venue every 2 s over REST, and nothing on the desk was live.
 * 3. Done bar: the cases below.
 */
class FakeSocket implements SocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: Record<string, unknown>[] = [];
  closed = false;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.closed = true;
  }
  frame(body: unknown) {
    this.onmessage?.({ data: JSON.stringify(body) });
  }
  ackAll() {
    for (const op of this.sent.filter((s) => s.op === 'subscribe')) {
      const channels = op.channels as { ch: string; market: string }[];
      this.frame({
        op: 'ack',
        for: 'subscribe',
        id: op.id,
        results: channels.map((c, i) => ({ i, ch: c.ch, market: c.market, ok: true })),
      });
    }
  }
}

let sockets: FakeSocket[];
const open = () => {
  const s = new FakeSocket();
  sockets.push(s);
  return s;
};
const watcher = () => {
  const seen: LiveUpdate[] = [];
  let downs = 0;
  return {
    seen,
    downs: () => downs,
    watcher: { update: (u: LiveUpdate) => void seen.push(u), down: () => void downs++ },
  };
};

beforeEach(() => {
  sockets = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('createLiveMarket', () => {
  it("a market's venue trades are live on trades.live or a print, each print told newest first, and down at unavailable", () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, now: () => 9 });
    const tape = watcher();
    live.watch({ ch: 'trades', market: 'BTC-PERP' }, tape.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    expect(s.sent[0]).toMatchObject({ op: 'subscribe', channels: [{ ch: 'trades', market: 'BTC-PERP' }] });
    s.ackAll();
    // The ack alone says nothing: a quiet market and a dead push look the same until svc-ws says which.
    expect(tape.seen).toEqual([]);
    const trade = {
      type: 'trade',
      marketId: 'BTC-PERP',
      sequence: 1,
      price: '60100',
      quantity: '0.3',
      ts: '2026-12-05T10:00:00.000Z',
      kind: 'unknown',
    };
    // Our own engine's print carries no trade id: not the venue's tape.
    s.frame({ ch: 'trades', market: 'BTC-PERP', data: trade });
    s.frame({ ch: 'trades', market: 'BTC-PERP', data: { ...trade, tradeId: '77', price: 60100 } });
    expect(tape.seen).toEqual([]);
    s.frame({ ch: 'trades', market: 'BTC-PERP', data: { type: 'status', code: 'trades.live', marketId: 'BTC-PERP' } });
    expect(tape.seen).toEqual([{ ch: 'trades', prints: [], at: 9 }]);
    s.frame({ ch: 'trades', market: 'BTC-PERP', data: { ...trade, tradeId: '77', side: 'sell' } });
    expect(tape.seen.at(-1)).toEqual({
      ch: 'trades',
      prints: [{ tradeId: '77', price: '60100', amount: '0.3', takerSide: 'sell', tradedAt: '2026-12-05T10:00:00.000Z' }],
      at: 9,
    });
    // A panel that joins hears at once that the tape is live, with no prints of its own.
    const late = watcher();
    live.watch({ ch: 'trades', market: 'BTC-PERP' }, late.watcher);
    expect(late.seen).toEqual([{ ch: 'trades', prints: [], at: 9 }]);
    s.frame({ ch: 'trades', market: 'BTC-PERP', data: { type: 'status', code: 'trades.unavailable', marketId: 'BTC-PERP' } });
    expect(tape.downs()).toBe(1);
    expect(late.downs()).toBe(1);
  });
});
