// @vitest-environment happy-dom
/**
 * Both desks read their order book from svc-ws's live book stream (`useLiveSocket`), never a REST poll.
 */
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Loadable } from '../../../data/types';

const restCalls = vi.hoisted(() => [] as string[]);

vi.mock('../../../features/session/session', () => ({
  useSession: () => ({
    userId: null,
    api: {
      rest: vi.fn(async (path: string) => {
        restCalls.push(path);
        return { ok: false, reason: 'unreachable', message: 'no REST book poll' };
      }),
    },
  }),
}));

import { DESK_INTERVALS, useBook } from './data';
import { useVenuePublicBook } from '../futures/data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readonly sent: string[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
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

const originalWebSocket = globalThis.WebSocket;
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  restCalls.length = 0;
  (globalThis as { WebSocket: unknown }).WebSocket = FakeWebSocket;
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  (globalThis as { WebSocket: unknown }).WebSocket = originalWebSocket;
  vi.useRealTimers();
});

describe('both desks stream their order book from svc-ws, never polling REST (#12365)', () => {
  it('spot desk useBook subscribes to /ws/stream book channel, applies snapshot+delta, and deletes the 2 s REST poll', async () => {
    expect('book' in DESK_INTERVALS).toBe(false);
    const state: { current: Loadable<unknown> } = { current: { status: 'loading' } };
    function Probe({ symbol }: { symbol: string }) {
      const book = useBook(symbol);
      useEffect(() => {
        state.current = book;
      });
      return null;
    }
    root = createRoot(host);
    await act(async () => root!.render(createElement(Probe, { symbol: 'BTC/USDT' })));

    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toMatch(/^wss?:\/\/.+\/ws\/stream$/);
    await act(async () => ws.onopen?.({}));
    expect(JSON.parse(ws.sent[0]!)).toEqual({
      op: 'subscribe',
      id: 'book',
      channels: [{ ch: 'book', market: 'BTC/USDT' }],
    });

    await act(async () => {
      ws.emit({ op: 'ack', for: 'subscribe', id: 'book', results: [{ i: 0, ch: 'book', market: 'm-btc', ok: true }] });
      ws.emit({
        ch: 'book',
        market: 'm-btc',
        data: { type: 'snapshot', marketId: 'm-btc', sequence: 10, bids: [['64999.9', '1']], asks: [['65000.1', '2']] },
      });
    });
    expect(state.current.status).toBe('ready');
    if (state.current.status === 'ready') {
      expect(state.current.data).toMatchObject({ symbol: 'BTC/USDT', bids: [['64999.9', '1']], asks: [['65000.1', '2']], nonce: 10 });
    }

    // Sequenced delta updates the book immediately with no REST call.
    await act(async () => {
      ws.emit({
        ch: 'book',
        market: 'm-btc',
        data: { type: 'delta', marketId: 'm-btc', fromSequence: 10, sequence: 11, bids: [['65000.0', '3']], asks: [] },
      });
    });
    expect(state.current.status).toBe('ready');
    if (state.current.status === 'ready') {
      expect(state.current.data).toMatchObject({
        bids: [
          ['65000.0', '3'],
          ['64999.9', '1'],
        ],
        nonce: 11,
      });
    }

    // Sequence gap refuses stale state and asks svc-ws to resync.
    await act(async () => {
      ws.emit({
        ch: 'book',
        market: 'm-btc',
        data: { type: 'delta', marketId: 'm-btc', fromSequence: 15, sequence: 16, bids: [], asks: [] },
      });
    });
    expect(state.current.status).toBe('error');
    expect(JSON.parse(ws.sent[1]!)).toEqual({
      op: 'resync',
      id: 'book-resync',
      channels: [{ ch: 'book', market: 'm-btc' }],
    });

    // Zero REST calls to /orderbook or /venue/public-book, even across timer ticks.
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(restCalls).toEqual([]);
  });

  it('perp venue desk useVenuePublicBook subscribes to /ws/stream, slices to depth, and never polls /venue/public-book', async () => {
    const state: { current: Loadable<unknown> } = { current: { status: 'loading' } };
    function Probe({ symbol }: { symbol: string | null }) {
      const book = useVenuePublicBook(symbol, 2);
      useEffect(() => {
        state.current = book;
      });
      return null;
    }
    root = createRoot(host);
    await act(async () => root!.render(createElement(Probe, { symbol: 'BTC-PERP' })));

    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0]!;
    await act(async () => ws.onopen?.({}));
    expect(JSON.parse(ws.sent[0]!)).toEqual({
      op: 'subscribe',
      id: 'book',
      channels: [{ ch: 'book', market: 'BTC-PERP' }],
    });

    await act(async () => {
      ws.emit({ op: 'ack', for: 'subscribe', id: 'book', results: [{ i: 0, ch: 'book', market: 'BTC-PERP', ok: true }] });
      ws.emit({
        ch: 'book',
        market: 'BTC-PERP',
        data: {
          type: 'snapshot',
          marketId: 'BTC-PERP',
          sequence: 5,
          bids: [
            ['60000', '1'],
            ['59990', '2'],
            ['59980', '3'],
          ],
          asks: [
            ['60010', '1'],
            ['60020', '2'],
            ['60030', '3'],
          ],
        },
      });
    });
    expect(state.current.status).toBe('ready');
    if (state.current.status === 'ready') {
      expect(state.current.data).toMatchObject({
        value: {
          symbol: 'BTC-PERP',
          sequence: 5,
          bids: [
            { price: '60000', amount: '1' },
            { price: '59990', amount: '2' },
          ],
          asks: [
            { price: '60010', amount: '1' },
            { price: '60020', amount: '2' },
          ],
        },
      });
    }

    // Engine unavailable status stops showing stale rows; socket close does too.
    await act(async () => {
      ws.emit({ ch: 'book', market: 'BTC-PERP', data: { type: 'status', code: 'depth.engine_unavailable', marketId: 'BTC-PERP' } });
    });
    expect(state.current.status).toBe('error');

    await act(async () => vi.advanceTimersByTime(10_000));
    expect(restCalls).toEqual([]);
  });
});
