import { describe, expect, it, vi } from 'vitest';
import type { LinkEvent } from '../../../data/feed-link';
import type { OpenSocket, SocketLike } from '../../../shared/live-socket';
import { createLiveMarket } from './live-market';

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  readonly sent: string[] = [];
  closed = false;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.onclose?.();
  }
}

describe('createLiveMarket wake handling', () => {
  it('reconnects once promptly, ignores the old socket and backs off through repeated disconnects', () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const market = createLiveMarket(() => 'wss://example.test/ws', {
      open: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      lingerMs: 0,
      link: () => () => undefined,
    });
    const update = vi.fn();
    const down = vi.fn();
    const stop = market.watch({ ch: 'marks' }, { update, down });
    const frame = {
      data: JSON.stringify({ ch: 'marks', data: { type: 'snapshot', at: 10_500, marks: { 'BTC-PERP': '95000.123456789' } } }),
    };
    try {
      const first = sockets[0]!;
      first.onopen?.();
      first.close();
      vi.advanceTimersByTime(149);
      expect(sockets).toHaveLength(1);
      vi.advanceTimersByTime(101);
      expect(sockets).toHaveLength(2);
      const second = sockets[1]!;
      second.onopen?.();
      second.onmessage?.(frame);
      down.mockClear();
      first.onopen?.();
      first.onerror?.();
      first.onmessage?.(frame);
      first.onclose?.();
      expect(down).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(1);
      second.close();
      vi.advanceTimersByTime(1_999);
      expect(sockets).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(3);
      sockets[2]!.onopen?.();
      vi.advanceTimersByTime(2_001);
      sockets[2]!.close();
      vi.advanceTimersByTime(250);
      expect(sockets).toHaveLength(4);
    } finally {
      stop();
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it('probes a recently-active socket with resync on woke instead of dropping it, and reopens after long silence', () => {
    let nowMs = 10_000;
    const link: { fire: ((event: LinkEvent) => void) | null } = { fire: null };
    const sockets: FakeSocket[] = [];
    const open: OpenSocket = () => {
      const sock = new FakeSocket();
      sockets.push(sock);
      return sock;
    };

    const market = createLiveMarket(() => 'wss://example.test/ws', {
      open,
      now: () => nowMs,
      lingerMs: 0,
      link: (listener) => {
        link.fire = listener;
        return () => {
          link.fire = null;
        };
      },
    });

    let downs = 0;
    const stop = market.watch(
      { ch: 'trades', market: 'BTC-PERP' },
      {
        update: () => undefined,
        down: () => {
          downs += 1;
        },
      },
    );

    expect(sockets).toHaveLength(1);
    sockets[0]!.onopen?.();
    expect(downs).toBe(0);

    // Recent traffic (< 12s): 'woke' sends resync without tearing down the healthy socket.
    nowMs += 5_000;
    link.fire?.('woke');
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closed).toBe(false);
    expect(downs).toBe(0);
    expect(sockets[0]!.sent.some((frame) => frame.includes('"op":"resync"'))).toBe(true);

    // Long silence (>= 12s, e.g. after OS sleep): 'woke' reopens immediately instead of waiting for a timeout.
    nowMs += 60_000;
    link.fire?.('woke');
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.closed).toBe(true);

    stop();
  });

  // Catches: a mark stamped with the moment it reached this browser, so one that was held up on the way overtakes a newer listing; or an old set of marks replayed to whoever asks later.
  it('gives a mark the moment the exchange’s side gave it, leaves out one without a moment, and replays none', () => {
    const sockets: FakeSocket[] = [];
    const market = createLiveMarket(() => 'wss://example.test/ws', {
      open: () => {
        const sock = new FakeSocket();
        sockets.push(sock);
        return sock;
      },
      now: () => 99_000,
      lingerMs: 0,
      link: () => () => undefined,
    });
    const heard: unknown[] = [];
    const stop = market.watch({ ch: 'marks' }, { update: (u) => void heard.push(u), down: () => void heard.push('down') });
    const sock = sockets[0]!;
    sock.onopen?.();
    const say = (data: unknown) => sock.onmessage?.({ data: JSON.stringify({ ch: 'marks', data }) });
    say({ type: 'snapshot', at: 10_500, marks: { 'BTC-PERP': '95000.123456789', 'ETH-PERP': 3200 } });
    for (const at of [undefined, null, '10600', -1, 1.5, 9e15]) say({ type: 'update', at, marks: { 'BTC-PERP': '1' } });
    say({ type: 'update', at: 11_500, marks: { 'BTC-PERP': '95001' } });
    expect(heard).toEqual([
      { ch: 'marks', whole: true, marks: new Map([['BTC-PERP', '95000.123456789']]), at: 10_500 },
      { ch: 'marks', whole: false, marks: new Map([['BTC-PERP', '95001']]), at: 11_500 },
    ]);

    const late: unknown[] = [];
    const stopLate = market.watch({ ch: 'marks' }, { update: (u) => void late.push(u), down: () => undefined });
    expect(late).toEqual([]);
    say({ type: 'status', code: 'marks.unavailable' });
    expect(heard.at(-1)).toBe('down');
    stopLate();
    stop();
  });

  // Catches: after sleep or a silent socket, replaying a cached sub.last book to a new watcher as if it were live.
  it('reports socket openness and replays a cached book only while fresh on an open socket', () => {
    let nowMs = 10_000;
    const sockets: FakeSocket[] = [];
    const market = createLiveMarket(() => 'wss://example.test/ws', {
      open: () => {
        const sock = new FakeSocket();
        sockets.push(sock);
        return sock;
      },
      now: () => nowMs,
      lingerMs: 0,
      link: () => () => undefined,
    });
    expect(market.isOpen?.()).toBe(false);
    const firstHeard: unknown[] = [];
    const stop1 = market.watch({ ch: 'book', market: 'BTC-PERP' }, { update: (u) => void firstHeard.push(u), down: () => undefined });
    const sock = sockets[0]!;
    sock.onopen?.();
    expect(market.isOpen?.()).toBe(true);
    sock.onmessage?.({
      data: JSON.stringify({
        ch: 'book',
        market: 'BTC-PERP',
        data: { type: 'snapshot', marketId: 'BTC-PERP', sequence: 1, bids: [['60000', '1']], asks: [['60001', '1']] },
      }),
    });
    expect(firstHeard).toHaveLength(1);

    // Fresh (< 12s): second watcher receives the live book immediately.
    nowMs += 2_000;
    const freshHeard: unknown[] = [];
    const stop2 = market.watch({ ch: 'book', market: 'BTC-PERP' }, { update: (u) => void freshHeard.push(u), down: () => undefined });
    expect(freshHeard).toHaveLength(1);
    stop2();

    // Quiet book unchanged for 13s on a healthy socket (another message kept heardAt fresh): still replayed.
    nowMs += 11_000;
    sock.onmessage?.({ data: JSON.stringify({ op: 'pong' }) });
    nowMs += 2_000;
    const quietHeard: unknown[] = [];
    const stopQuiet = market.watch({ ch: 'book', market: 'BTC-PERP' }, { update: (u) => void quietHeard.push(u), down: () => undefined });
    expect(quietHeard).toHaveLength(1);
    stopQuiet();

    // After 1 hour asleep (>= 12s silence): cached sub.last is NOT replayed, and a buffered pre-sleep frame reopens instead of stamping wake time.
    nowMs += 3_600_000;
    const staleHeard: unknown[] = [];
    const stop3 = market.watch({ ch: 'book', market: 'BTC-PERP' }, { update: (u) => void staleHeard.push(u), down: () => undefined });
    expect(staleHeard).toEqual([]);
    const beforeBuffered = firstHeard.length;
    sock.onmessage?.({
      data: JSON.stringify({
        ch: 'book',
        market: 'BTC-PERP',
        data: { type: 'snapshot', marketId: 'BTC-PERP', sequence: 2, bids: [['59000', '1']], asks: [['59001', '1']] },
      }),
    });
    expect(firstHeard).toHaveLength(beforeBuffered);
    expect(sockets).toHaveLength(2);
    expect(sock.closed).toBe(true);
    stop3();
    stop1();
  });
});

// Mirrors the two independent limits of the practice stream. Unsubscribe and resync
// cost one operation per channel too, even for a channel the server doesn't have.
class PracticeSocket extends FakeSocket {
  readonly active = new Set<string>();
  private credit = 32;
  private at = performance.now();
  readonly violations: string[] = [];
  override send(raw: string) {
    super.send(raw);
    const frame = JSON.parse(raw);
    this.credit = Math.min(32, this.credit + ((performance.now() - this.at) * 32) / 1000) - frame.channels.length;
    this.at = performance.now();
    if (this.credit < 0) this.violations.push('rate');
    for (const channel of frame.channels) {
      const key = JSON.stringify(channel);
      if (frame.op === 'subscribe') {
        if (this.active.has(key)) this.violations.push('duplicate');
        this.active.add(key);
        if (this.active.size > 32) this.violations.push('seats');
      } else if (frame.op === 'unsubscribe' && !this.active.delete(key)) this.violations.push('unwatched');
      else if (frame.op === 'resync' && !this.active.has(key)) this.violations.push('no subscription');
    }
  }
}

const hourly = (i: number) => ({ ch: 'candles', market: 'ROW-' + i, interval: '1h' }) as const;
const noop = { update: () => undefined, down: () => undefined };
const practice = () => {
  const sockets: PracticeSocket[] = [];
  const market = createLiveMarket(() => 'wss://example.test/ws', {
    open: () => {
      const socket = new PracticeSocket();
      sockets.push(socket);
      return socket;
    },
    retryMs: 10,
    lingerMs: 0,
    link: () => () => undefined,
  });
  return { sockets, market };
};

// Catches: a wide desk opens gradually but resends the whole watchlist on one reconnect,
// so the server closes every new socket while HTTP keeps parts of the desk moving.
it('recovers the current market before the watchlist after a drop, including a second drop during refill', async () => {
  vi.useFakeTimers();
  const { sockets, market } = practice();
  const stops: (() => void)[] = [];
  try {
    const marks = { ch: 'marks' } as const,
      book = { ch: 'book', market: 'BTC-PERP' } as const,
      tape = { ch: 'trades', market: 'BTC-PERP' } as const;
    const chart = { ch: 'candles', market: 'ETH-PERP', interval: '4h' } as const;
    const update = vi.fn();
    for (let i = 0; i < 43; i++) stops.push(market.watch(hourly(i), noop));
    for (const ch of [marks, book, tape, chart]) stops.push(market.watch(ch, { update, down: noop.down }));
    const first = sockets[0]!;
    first.onopen?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(first.violations).toEqual([]);
    expect(first.active.size).toBe(32);
    first.close();
    stops[0]!();
    await vi.advanceTimersByTimeAsync(10);
    const next = sockets[1]!;
    next.onopen?.();
    for (const ch of [marks, book, tape, chart]) expect(next.active.has(JSON.stringify(ch))).toBe(true);
    const sent = next.sent.length;
    next.close();
    await vi.advanceTimersByTimeAsync(10);
    const back = sockets[2]!;
    back.onopen?.();
    const frame = { data: JSON.stringify({ ch: 'marks', data: { type: 'snapshot', at: 12500, marks: { 'BTC-PERP': '60600' } } }) };
    next.onmessage?.(frame);
    back.onmessage?.(frame);
    await vi.advanceTimersByTimeAsync(1100);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[0].marks.get('BTC-PERP')).toBe('60600');
    expect(next.sent).toHaveLength(sent);
    expect(back.active.has(JSON.stringify(hourly(0)))).toBe(false);
    expect(back.active.size).toBe(32);
    expect(sockets.flatMap((s) => s.violations)).toEqual([]);
  } finally {
    for (const stop of stops) stop();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
  }
});

// Catches: replacing a whole list spends the same budget twice, a queued request survives its last watcher,
// or a displaced channel keeps reporting a live reading and never gets promoted when room returns.
it('shares one seat, drops a displaced row to polling and promotes it again without sending abandoned work', async () => {
  vi.useFakeTimers();
  const { sockets, market } = practice();
  const stops: (() => void)[] = [];
  try {
    const down = vi.fn(),
      update = vi.fn();
    for (let i = 0; i < 32; i++) stops.push(market.watch(hourly(i), i === 31 ? { down, update } : noop));
    const socket = sockets[0]!;
    socket.onopen?.();
    await vi.advanceTimersByTimeAsync(1200);
    const print = () =>
      socket.onmessage?.({
        data: JSON.stringify({ ...hourly(31), data: { type: 'candle', t: 123, o: '1', l: '1', h: '2', c: '2', v: '4' } }),
      });
    print();
    expect(update).toHaveBeenCalledTimes(1);
    const a = market.watch({ ch: 'marks' }, noop);
    const b = market.watch({ ch: 'marks' }, { ...noop });
    await vi.advanceTimersByTimeAsync(1);
    expect(down).toHaveBeenCalledTimes(1);
    a();
    await vi.advanceTimersByTimeAsync(1);
    print();
    expect(update).toHaveBeenCalledTimes(1);
    expect(socket.active.has(JSON.stringify({ ch: 'marks' }))).toBe(true);
    b();
    await vi.advanceTimersByTimeAsync(1);
    print();
    expect(update).toHaveBeenCalledTimes(2);
    for (const stop of stops) stop();
    for (let i = 50; i < 92; i++) stops.push(market.watch(hourly(i), noop));
    await vi.advanceTimersByTimeAsync(1);
    stops[32]!();
    await vi.advanceTimersByTimeAsync(4000);
    expect(socket.active.size).toBe(32);
    expect(socket.active.has(JSON.stringify(hourly(51)))).toBe(true);
    expect(socket.sent.some((raw) => raw.includes('"ROW-50"'))).toBe(false);
    expect(socket.violations).toEqual([]);
    expect(sockets).toHaveLength(1);
  } finally {
    for (const stop of stops) stop();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
  }
});

// Catches: a slow refusal for the previous watcher turns off a replacement with the same key.
it('ignores an old acknowledgement after the last watcher leaves, but honors a refusal for the new request', async () => {
  vi.useFakeTimers();
  const { sockets, market } = practice();
  const marks = { ch: 'marks' } as const;
  const keep = market.watch(hourly(1), noop);
  const leave = market.watch(marks, noop);
  const socket = sockets[0]!;
  socket.onopen?.();
  leave();
  await vi.advanceTimersByTimeAsync(1);
  const down = vi.fn(),
    update = vi.fn();
  const stop = market.watch(marks, { down, update });
  try {
    await vi.advanceTimersByTimeAsync(1);
    const [old, current] = socket.sent.map((raw) => JSON.parse(raw)).filter((f) => f.op === 'subscribe');
    const refuse = (id: string) => socket.onmessage?.({ data: JSON.stringify({ op: 'ack', id, results: [{ i: 0, ok: false }] }) });
    refuse(old.id);
    expect(down).not.toHaveBeenCalled();
    refuse(current.id);
    expect(down).toHaveBeenCalledTimes(1);
    socket.onmessage?.({ data: JSON.stringify({ ch: 'marks', data: { type: 'snapshot', at: 1234, marks: { 'BTC-PERP': '59800' } } }) });
    expect(update).not.toHaveBeenCalled();
  } finally {
    stop();
    keep();
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
  }
});
