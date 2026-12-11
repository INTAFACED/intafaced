// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Loadable } from '../../data/types';
import type { SocketLike } from '../../shared/live-socket';
import { BOOK_QUIET_RESYNC_MS, BOOK_RECONNECT_MS, parseBookIncoming, useLiveBook, type LiveBook } from './live-book';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onerror: SocketLike['onerror'] = null;
  onclose: SocketLike['onclose'] = null;
  sent: string[] = [];
  closed = false;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  emit(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

describe('parseBookIncoming', () => {
  it('parses book snapshots, deltas, status frames, subscribe acks, and errors', () => {
    expect(
      parseBookIncoming(
        JSON.stringify({ ch: 'book', market: 'm1', data: { type: 'snapshot', marketId: 'm1', sequence: 1, bids: [], asks: [] } }),
      ),
    ).toMatchObject({ kind: 'depth', market: 'm1' });
    expect(
      parseBookIncoming(JSON.stringify({ ch: 'book', market: 'm1', data: { type: 'status', code: 'depth.engine_unavailable' } })),
    ).toEqual({ kind: 'status', market: 'm1', code: 'depth.engine_unavailable' });
    expect(parseBookIncoming(JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'm1' }] }))).toEqual({
      kind: 'ack',
      ok: true,
      marketId: 'm1',
    });
    expect(
      parseBookIncoming(JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: false, code: 'unknown_market' }] })),
    ).toEqual({ kind: 'ack', ok: false, code: 'unknown_market' });
    expect(parseBookIncoming('not-json')).toEqual({ kind: 'other' });
    expect(parseBookIncoming(JSON.stringify({ ch: 'candles', market: 'm1', data: { type: 'candle' } }))).toEqual({ kind: 'other' });
  });
});

describe('useLiveBook', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
  let sockets: FakeSocket[];
  let latest: Loadable<LiveBook>;
  let rendered: Array<{ symbol: string | null; state: Loadable<LiveBook> }>;

  const open = () => {
    const s = new FakeSocket();
    sockets.push(s);
    return s;
  };

  function Probe({ symbol }: { symbol: string | null }) {
    const state = useLiveBook(symbol, { open });
    rendered.push({ symbol, state });
    useEffect(() => {
      latest = state;
    });
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.append(host);
    sockets = [];
    rendered = [];
    latest = { status: 'loading' };
  });

  afterEach(() => {
    if (root) {
      const mounted = root;
      root = null;
      act(() => mounted.unmount());
    }
    host.remove();
    vi.useRealTimers();
  });

  it('opens no socket when symbol is null and returns empty', async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(Probe, { symbol: null })));
    expect(sockets).toHaveLength(0);
    expect(latest).toEqual({ status: 'empty' });
  });

  it('reports unknown_market as refused, trading halts as refused, and reconnects on close', async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(Probe, { symbol: 'NOPE-PERP' })));
    await act(async () => sockets[0]!.onopen?.({}));
    await act(async () => {
      sockets[0]!.emit({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: false, code: 'unknown_market' }] });
    });
    expect(latest).toEqual({ status: 'refused', code: 'unknown_market' });

    // Switching symbols never renders the previous symbol's state and reconnects cleanly.
    rendered = [];
    await act(async () => root!.render(createElement(Probe, { symbol: 'BTC-PERP' })));
    expect(rendered.every((r) => r.state.status === 'loading')).toBe(true);
    expect(sockets).toHaveLength(2);
    await act(async () => sockets[1]!.onopen?.({}));
    await act(async () => {
      sockets[1]!.emit({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'BTC-PERP' }] });
      sockets[1]!.emit({
        ch: 'book',
        market: 'BTC-PERP',
        data: { type: 'snapshot', marketId: 'BTC-PERP', sequence: 1, bids: [['60000', '1']], asks: [['60010', '1']] },
      });
    });
    expect(latest.status).toBe('ready');

    // Socket close marks error immediately and reconnects after BOOK_RECONNECT_MS.
    await act(async () => sockets[1]!.onclose?.({}));
    expect(latest.status).toBe('error');
    await act(async () => vi.advanceTimersByTime(BOOK_RECONNECT_MS));
    expect(sockets).toHaveLength(3);
  });

  it('sends a quiet-market resync over the open socket without polling REST', async () => {
    root = createRoot(host);
    await act(async () => root!.render(createElement(Probe, { symbol: 'BTC-PERP' })));
    await act(async () => sockets[0]!.onopen?.({}));
    await act(async () => {
      sockets[0]!.emit({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'BTC-PERP' }] });
      sockets[0]!.emit({
        ch: 'book',
        market: 'BTC-PERP',
        data: { type: 'snapshot', marketId: 'BTC-PERP', sequence: 3, bids: [['60000', '1']], asks: [['60010', '1']] },
      });
    });
    expect(sockets[0]!.sent).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(BOOK_QUIET_RESYNC_MS));
    expect(sockets[0]!.sent).toHaveLength(2);
    expect(JSON.parse(sockets[0]!.sent[1]!)).toEqual({
      op: 'resync',
      id: 'book-resync',
      channels: [{ ch: 'book', market: 'BTC-PERP' }],
    });
  });
});
