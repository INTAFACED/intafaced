import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocketLike } from '../../../shared/live-socket';
import { createLiveMarket, type LiveUpdate } from './live-market';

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
const snapshot = (sequence: number, bid: string, ask: string) => ({
  ch: 'book',
  market: 'BTC-PERP',
  data: { type: 'snapshot', marketId: 'BTC-PERP', sequence, bids: [[bid, '1']], asks: [[ask, '2']] },
});

beforeEach(() => {
  sockets = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('createLiveMarket', () => {
  it('opens one socket for every panel and subscribes each channel once', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open });
    const a = watcher();
    const b = watcher();
    const c = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    live.watch({ ch: 'book', market: 'BTC-PERP' }, b.watcher);
    live.watch({ ch: 'candles', market: 'BTC-PERP', interval: '15m' }, c.watcher);
    expect(sockets).toHaveLength(1);
    sockets[0]!.onopen?.({});
    const subscribed = sockets[0]!.sent.filter((s) => s.op === 'subscribe').flatMap((s) => s.channels as unknown[]);
    expect(subscribed).toEqual([
      { ch: 'book', market: 'BTC-PERP' },
      { ch: 'candles', market: 'BTC-PERP', interval: '15m' },
    ]);
  });

  it('tells each panel the whole book on a snapshot and each delta, and a later panel the newest at once', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, now: () => 1_000 });
    const a = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.ackAll();
    s.frame(snapshot(5, '100', '101'));
    s.frame({
      ch: 'book',
      market: 'BTC-PERP',
      data: { type: 'delta', marketId: 'BTC-PERP', fromSequence: 5, sequence: 6, bids: [['100.5', '3']], asks: [] },
    });
    expect(a.seen.at(-1)).toEqual({
      ch: 'book',
      bids: [
        ['100.5', '3'],
        ['100', '1'],
      ],
      asks: [['101', '2']],
      at: 1_000,
    });
    const b = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, b.watcher);
    expect(b.seen).toEqual([a.seen.at(-1)]);
  });

  it('takes a snapshot svc-ws sends before its ack', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, now: () => 3 });
    const a = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.frame(snapshot(5, '100', '101'));
    s.ackAll();
    expect(a.seen).toEqual([{ ch: 'book', bids: [['100', '1']], asks: [['101', '2']], at: 3 }]);
    s.frame({
      ch: 'book',
      market: 'BTC-PERP',
      data: { type: 'delta', marketId: 'BTC-PERP', fromSequence: 5, sequence: 6, bids: [], asks: [['101', '0']] },
    });
    expect(a.seen.at(-1)).toMatchObject({ asks: [] });
  });

  it('after a reconnect a snapshot with a lower sequence (svc-ws restarted) is taken', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, retryMs: 10 });
    const a = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    sockets[0]!.onopen?.({});
    sockets[0]!.frame(snapshot(900, '100', '101'));
    sockets[0]!.onclose?.({});
    vi.advanceTimersByTime(10);
    sockets[1]!.onopen?.({});
    sockets[1]!.frame(snapshot(2, '90', '91'));
    expect(a.seen.at(-1)).toMatchObject({ bids: [['90', '1']] });
  });

  it('a gap tells down and asks for a resync; the next snapshot is live again', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open });
    const a = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.ackAll();
    s.frame(snapshot(5, '100', '101'));
    s.frame({
      ch: 'book',
      market: 'BTC-PERP',
      data: { type: 'delta', marketId: 'BTC-PERP', fromSequence: 7, sequence: 8, bids: [], asks: [] },
    });
    expect(a.downs()).toBe(1);
    expect(s.sent.at(-1)).toMatchObject({ op: 'resync', channels: [{ ch: 'book', market: 'BTC-PERP' }] });
    s.frame(snapshot(9, '99', '102'));
    expect(a.seen.at(-1)).toMatchObject({ bids: [['99', '1']], asks: [['102', '2']] });
  });

  it('an unavailable book, a refused channel and a closed socket each tell down; a reconnect subscribes again', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, retryMs: 2_000 });
    const a = watcher();
    const r = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    live.watch({ ch: 'book', market: 'NOPE-PERP' }, r.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    const op = s.sent[0]!;
    s.frame({
      op: 'ack',
      for: 'subscribe',
      id: op.id,
      results: [
        { i: 0, ch: 'book', market: 'BTC-PERP', ok: true },
        { i: 1, ch: 'book', market: 'NOPE-PERP', ok: false, code: 'unknown_market' },
      ],
    });
    expect(r.downs()).toBe(1);
    s.frame(snapshot(1, '100', '101'));
    s.frame({ ch: 'book', market: 'BTC-PERP', data: { type: 'status', code: 'depth.engine_unavailable', marketId: 'BTC-PERP' } });
    expect(a.downs()).toBe(1);
    s.onclose?.({});
    expect(a.downs()).toBe(2);
    vi.advanceTimersByTime(2_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen?.({});
    expect(sockets[1]!.sent[0]).toMatchObject({ op: 'subscribe' });
  });

  it('puts a candle frame through only for its own interval, and refuses one that is not decimal strings', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, now: () => 7 });
    const m15 = watcher();
    live.watch({ ch: 'candles', market: 'BTC-PERP', interval: '15m' }, m15.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.ackAll();
    const candle = { type: 'candle', marketId: 'BTC-PERP', t: 900_000, o: '1', h: '2', l: '0.5', c: '1.5', v: '10', closed: false };
    s.frame({ ch: 'candles', market: 'BTC-PERP', interval: '1m', data: { ...candle, interval: '1m' } });
    s.frame({ ch: 'candles', market: 'BTC-PERP', interval: '15m', data: { ...candle, interval: '15m', c: 1.5 } });
    expect(m15.seen).toEqual([]);
    s.frame({ ch: 'candles', market: 'BTC-PERP', interval: '15m', data: { ...candle, interval: '15m' } });
    expect(m15.seen).toEqual([{ ch: 'candles', candle: { t: 900_000, o: '1', h: '2', l: '0.5', c: '1.5', v: '10' }, at: 7 }]);
  });

  // Catches: a quiet market's chart a whole minute behind: svc-ws forgets the candles it could not read and then has none to send until the next print, so an app that ignores the notice neither hears nor asks for the new minute.
  it('unavailable candles tell down, only for their own interval', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open });
    const m1 = watcher();
    const m15 = watcher();
    live.watch({ ch: 'candles', market: 'BTC-PERP', interval: '1m' }, m1.watcher);
    live.watch({ ch: 'candles', market: 'BTC-PERP', interval: '15m' }, m15.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.ackAll();
    const data = { type: 'status', code: 'candles.unavailable', marketId: 'BTC-PERP', interval: '1m' };
    s.frame({ ch: 'candles', market: 'BTC-PERP', interval: '1m', data });
    expect([m1.downs(), m15.downs()]).toEqual([1, 0]);
  });

  // Catches: every row of the watchlist standing on its last price after a dropped connection while the page says it is live; the types cannot say that a marks subscription is asked for again, nor that its first answer replaces what was held.
  it('one marks subscription carries every market, says when it stops, and comes back whole on the next connection', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, retryMs: 10, now: () => 7 });
    const every = watcher();
    live.watch({ ch: 'marks' }, every.watcher);
    const first = sockets[0]!;
    first.onopen?.({});
    expect(first.sent).toEqual([{ op: 'subscribe', id: 'live-1', channels: [{ ch: 'marks' }] }]);
    first.frame({ op: 'ack', for: 'subscribe', id: 'live-1', results: [{ i: 0, ch: 'marks', ok: true }] });
    first.frame({ ch: 'marks', data: { type: 'snapshot', at: 1, marks: { 'BTC-PERP': '100', 'ETH-PERP': 5 } } });
    first.frame({ ch: 'marks', data: { type: 'update', at: 2, marks: { 'BTC-PERP': '101' } } });
    first.frame({ ch: 'marks', data: { type: 'status', code: 'marks.unavailable' } });
    expect(every.downs()).toBe(1);
    first.onclose?.({});
    vi.advanceTimersByTime(10);
    sockets[1]!.onopen?.({});
    expect(sockets[1]!.sent[0]).toMatchObject({ op: 'subscribe', channels: [{ ch: 'marks' }] });
    sockets[1]!.frame({ ch: 'marks', data: { type: 'snapshot', at: 3, marks: { 'BTC-PERP': '102' } } });
    expect(every.seen).toEqual([
      { ch: 'marks', whole: true, marks: new Map([['BTC-PERP', '100']]), at: 7 },
      { ch: 'marks', whole: false, marks: new Map([['BTC-PERP', '101']]), at: 7 },
      { ch: 'marks', whole: true, marks: new Map([['BTC-PERP', '102']]), at: 7 },
    ]);
  });

  it("a market's venue trades are live on trades.live or a print, each print told newest first, and down at unavailable", () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, now: () => 9 });
    const tape = watcher();
    live.watch({ ch: 'trades', market: 'BTC-PERP' }, tape.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    expect(s.sent[0]).toMatchObject({ op: 'subscribe', channels: [{ ch: 'trades', market: 'BTC-PERP' }] });
    s.ackAll();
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
    const late = watcher();
    live.watch({ ch: 'trades', market: 'BTC-PERP' }, late.watcher);
    expect(late.seen).toEqual([{ ch: 'trades', prints: [], at: 9 }]);
    s.frame({ ch: 'trades', market: 'BTC-PERP', data: { type: 'status', code: 'trades.unavailable', marketId: 'BTC-PERP' } });
    expect(tape.downs()).toBe(1);
    expect(late.downs()).toBe(1);
  });

  it('the last panel to leave unsubscribes, and the socket closes once nobody has watched for the linger', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, lingerMs: 5_000 });
    const a = watcher();
    const stop = live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    stop();
    expect(s.sent.at(-1)).toEqual({ op: 'unsubscribe', channels: [{ ch: 'book', market: 'BTC-PERP' }] });
    vi.advanceTimersByTime(4_999);
    expect(s.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(s.closed).toBe(true);
  });

  it('a market switch inside the linger keeps the one socket', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, lingerMs: 5_000 });
    const stop = live.watch({ ch: 'book', market: 'BTC-PERP' }, watcher().watcher);
    sockets[0]!.onopen?.({});
    stop();
    live.watch({ ch: 'book', market: 'ETH-PERP' }, watcher().watcher);
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closed).toBe(false);
    expect(sockets[0]!.sent.at(-1)).toMatchObject({ op: 'subscribe', channels: [{ ch: 'book', market: 'ETH-PERP' }] });
  });

  // Catches: a price that stands still and still reads live: a connection that died without closing sends no event at all, so nothing but its silence tells it from a quiet market.
  it('a stream that falls silent without closing is asked, then told down and opened again', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open });
    const a = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.ackAll();
    s.frame(snapshot(5, '100', '101'));
    vi.advanceTimersByTime(20_000);
    expect(s.sent.filter((op) => op.op === 'resync')).toHaveLength(1);
    expect(a.downs()).toBe(1);
    expect(s.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen?.({});
    sockets[1]!.frame(snapshot(1, '90', '91'));
    expect(a.seen.at(-1)).toMatchObject({ bids: [['90', '1']] });
  });

  // Catches: a quiet market taken for a dead connection, so its stream is closed and opened every few seconds and its price flickers.
  it('a quiet market whose stream still answers keeps its one connection and stays live', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open });
    const a = watcher();
    live.watch({ ch: 'trades', market: 'BTC-PERP' }, a.watcher);
    const s = sockets[0]!;
    s.onopen?.({});
    s.ackAll();
    for (let second = 0; second < 60; second += 1) {
      const asked = s.sent.length;
      vi.advanceTimersByTime(1_000);
      for (const op of s.sent.slice(asked))
        s.frame({
          op: 'ack',
          for: op.op,
          id: op.id,
          results: [{ i: 0, ch: 'trades', market: 'BTC-PERP', ok: false, code: 'unsupported' }],
        });
    }
    expect(a.downs()).toBe(0);
    expect(sockets).toHaveLength(1);
  });

  // Catches: a desk that waits for ever on a connection that neither opens nor fails; no event arrives to act on.
  it('a connection that never opens is given up and tried again', () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open });
    live.watch({ ch: 'book', market: 'BTC-PERP' }, watcher().watcher);
    vi.advanceTimersByTime(20_000);
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets).toHaveLength(2);
  });

  // Catches: a price that still reads live after the network is gone, or a stream that stays shut after it is back.
  it('a lost network tells down at once, and its return opens the stream again', () => {
    let tell: (event: 'offline' | 'online' | 'woke' | 'answered') => void = () => undefined;
    const link = (listener: typeof tell) => ((tell = listener), () => undefined);
    const live = createLiveMarket(() => 'ws://test/ws/stream', { open, link });
    const a = watcher();
    live.watch({ ch: 'book', market: 'BTC-PERP' }, a.watcher);
    sockets[0]!.onopen?.({});
    sockets[0]!.frame(snapshot(5, '100', '101'));
    tell('offline');
    expect(a.downs()).toBe(1);
    const before = sockets.length;
    tell('online');
    expect(sockets.length).toBeGreaterThan(before);
    sockets.at(-1)!.onopen?.({});
    sockets.at(-1)!.frame(snapshot(1, '90', '91'));
    expect(a.seen.at(-1)).toMatchObject({ bids: [['90', '1']] });
  });

  it('opens nothing where there is no stream', () => {
    const live = createLiveMarket(() => null, { open });
    live.watch({ ch: 'book', market: 'BTC-PERP' }, watcher().watcher);
    expect(sockets).toHaveLength(0);
  });
});
