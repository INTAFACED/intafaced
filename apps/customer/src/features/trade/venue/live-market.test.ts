import { describe, expect, it } from 'vitest';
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
});
