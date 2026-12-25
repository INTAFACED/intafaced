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
});
