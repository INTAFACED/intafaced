import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLiveStream, type SocketLike } from './live-socket';

const HEARS = ['onopen', 'onmessage', 'onerror', 'onclose'] as const;
const listeners = (all: readonly object[]) =>
  all.reduce((sum, one) => sum + HEARS.filter((name) => (one as Record<string, unknown>)[name] !== null).length, 0);

/** Like the browser's: whoever closes it hears of it later, and until then it holds its listeners. */
class Socket implements SocketLike {
  static all: Socket[] = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onerror: SocketLike['onerror'] = null;
  onclose: SocketLike['onclose'] = null;
  closed = 0;
  constructor(readonly url: string) {
    Socket.all.push(this);
  }
  send(): void {}
  close(): void {
    this.closed += 1;
  }
}
const handlers = () => ({ admit: () => true, open: vi.fn(), message: vi.fn(), error: vi.fn(), reconnecting: vi.fn() });

describe('a stream that is closed', () => {
  afterEach(() => {
    Socket.all = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Catches: an app that is open all day and keeps every connection it ever had, with its four listeners, after each sleep or break of the line.
  it.each([
    ['the browser’s own socket', undefined],
    ['a socket that was handed in', (url: string) => new Socket(url)],
  ])('holds nothing of %s any more after a hundred new connections', (_, open) => {
    vi.stubGlobal('WebSocket', Socket);
    const mine = handlers();
    let close = openLiveStream('wss://test', mine, 1_000, open);
    for (let at = 0; at < 100; at += 1) {
      Socket.all.at(-1)!.onopen?.({});
      close();
      close = openLiveStream('wss://test', mine, 1_000, open);
    }
    expect(Socket.all).toHaveLength(101);
    expect(listeners(Socket.all.slice(0, -1))).toBe(0);
    expect(Socket.all.slice(0, -1).every((one) => one.closed === 1)).toBe(true);

    // the one in use still hears everything
    Socket.all.at(-1)!.onmessage?.({ data: 'now' });
    expect(mine.open).toHaveBeenCalledTimes(100);
    expect(mine.message).toHaveBeenCalledExactlyOnceWith('now');
    expect(mine.reconnecting).not.toHaveBeenCalled();

    close();
    close();
    expect(listeners(Socket.all)).toBe(0);
    expect(Socket.all.at(-1)!.closed).toBe(1);
  });

  it('lets a socket go that the other side closed, and connects again', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', Socket);
    const mine = handlers();
    const close = openLiveStream('wss://test', mine, 1_000);
    Socket.all[0]!.onopen?.({});
    Socket.all[0]!.onclose?.({});
    expect(mine.reconnecting).toHaveBeenCalledOnce();
    expect(listeners([Socket.all[0]!])).toBe(0);
    vi.advanceTimersByTime(1_000);
    expect(Socket.all).toHaveLength(2);
    expect(listeners([Socket.all[1]!])).toBe(4);
    close();
    expect(Socket.all[0]!.closed).toBe(0);
  });

  // Catches: every open page knocking in the same moment, every two seconds, for as long as the services are away.
  it('many pages that lost the line together don’t knock together for as long as it is away', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', Socket);
    const pages = Array.from({ length: 40 }, () =>
      openLiveStream('wss://test', handlers(), 2_000, undefined, () => 150 + Math.random() * 100),
    );
    const at: number[] = [];
    const drop = () => Socket.all.splice(0).forEach((one) => one.onclose?.({}));
    drop();
    // the quick try and the one after it
    for (let ms = 0; ms < 2_300; ms += 10) {
      vi.advanceTimersByTime(10);
      drop();
    }
    for (let ms = 0; ms < 2_200; ms += 10) {
      vi.advanceTimersByTime(10);
      Socket.all.forEach(() => at.push(ms));
      Socket.all.splice(0);
    }
    expect(at).toHaveLength(40);
    for (let from = 0; from < 2_200; from += 100) expect(at.filter((ms) => ms >= from && ms < from + 100).length).toBeLessThan(20);
    for (const close of pages) close();
  });
});
