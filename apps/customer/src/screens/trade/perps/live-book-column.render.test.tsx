// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Unit card — the perp desk's book is live
 *
 * 1. Promise: the desk's book comes from svc-ws's live stream: a move the stream sends is on screen at once, and while the
 *    stream is live the desk stops reading the book every 2 s; when the stream drops it reads again.
 * 2. Break: the book was read every 2 s and nothing was live, so prices jumped where they should flow.
 * 3. Done bar: the cases below, on the desk's own book column with only the socket and the door stood in for.
 */
const rest = vi.hoisted(() => ({ calls: [] as string[], ask: '60010' }));
vi.mock('../../../features/session', () => {
  const api = {
    rest: async (path: string) => {
      rest.calls.push(path);
      const asOf = '2026-12-04T03:00:00.000Z';
      if (path === '/venue/book')
        return {
          ok: true,
          data: {
            venueId: 'sim',
            asOf,
            test: true,
            value: { symbol: 'BTC-PERP', bids: [{ price: '59990', amount: '1' }], asks: [{ price: rest.ask, amount: '1' }] },
          },
        };
      if (path === '/venue/trades') return { ok: true, data: { venueId: 'sim', asOf, test: true, value: [] } };
      return { ok: false, reason: 'unreachable', message: 'not in this test' };
    },
  };
  return { useApi: () => api, useSession: () => ({ api, userId: null }) };
});

import { BookColumn } from './PerpsChart';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly sent: Record<string, unknown>[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {}
  frame(body: unknown) {
    this.onmessage?.({ data: JSON.stringify(body) });
  }
}

const MARKET = {
  symbol: 'BTC-PERP',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  tickSize: '1',
  lotSize: '0.001',
  timeInForce: ['GTC'],
  mark: { known: false },
};
let root: Root;
let host: HTMLDivElement;
const realSocket = globalThis.WebSocket;

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.instances = [];
  rest.calls = [];
  rest.ask = '60010';
  (globalThis as { WebSocket: unknown }).WebSocket = FakeWebSocket;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.advanceTimersByTime(10_000);
  host.remove();
  (globalThis as { WebSocket: unknown }).WebSocket = realSocket;
  vi.useRealTimers();
});

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const asks = () =>
  [...host.querySelectorAll('[data-testid="perps-book-row"][data-side="ask"] [data-testid="perps-book-price"]')].map((n) =>
    n.textContent?.replace(/[^\d.]/g, ''),
  );
const bookReads = () => rest.calls.filter((p) => p === '/venue/book').length;

async function mount() {
  await act(async () =>
    root.render(
      <BookColumn
        id="book"
        market={MARKET as never}
        venueName="TEST venue"
        layers={{ toTicket: vi.fn(), lines: [], orderLines: [] } as never}
        only="book"
      />,
    ),
  );
  await flush();
}

function streamSnapshot(ask: string) {
  const socket = FakeWebSocket.instances[0]!;
  socket.frame({
    ch: 'book',
    market: 'BTC-PERP',
    data: { type: 'snapshot', marketId: 'BTC-PERP', sequence: 7, bids: [['59990', '1']], asks: [[ask, '1']] },
  });
}

describe("the perp desk's book", () => {
  it('opens one live stream, shows a move it sends at once, and stops reading the book while it is live', async () => {
    await mount();
    expect(asks()).toEqual(['60010']);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const socket = FakeWebSocket.instances[0]!;
    expect(socket.url).toMatch(/\/ws\/stream$/);
    act(() => socket.onopen?.({}));
    // The column's tape rides the same socket: one subscribe carries both.
    expect(socket.sent[0]).toMatchObject({ op: 'subscribe', channels: expect.arrayContaining([{ ch: 'book', market: 'BTC-PERP' }]) });
    act(() => streamSnapshot('60070'));
    expect(asks()).toEqual(['60070']);
    const before = bookReads();
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(bookReads()).toBe(before);
  });

  it('when the stream drops, reads the book again at once and every 2 s', async () => {
    await mount();
    const socket = FakeWebSocket.instances[0]!;
    act(() => socket.onopen?.({}));
    act(() => streamSnapshot('60070'));
    const before = bookReads();
    rest.ask = '60020';
    await act(async () => socket.onclose?.({}));
    await flush();
    expect(bookReads()).toBe(before + 1);
    expect(asks()).toEqual(['60020']);
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(bookReads()).toBe(before + 2);
  });
});
