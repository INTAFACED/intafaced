// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Unit card — the perp desk's tape is live
 *
 * 1. Promise: the desk's tape comes from svc-ws's live stream of the venue's trades: a print the stream sends is on
 *    screen at once, and while the venue's push is live (a quiet market too) the desk stops reading the tape every 2 s;
 *    when the push is unavailable or the stream drops it reads again at once.
 * 2. Break: the tape was read every 2 s and nothing was live, so the last trade lagged the venue by up to 2 s.
 * 3. Done bar: the cases below, on the desk's own book column with only the socket and the door stood in for.
 */
const rest = vi.hoisted(() => ({ calls: [] as string[], ask: '60010', last: '60000' }));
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
      if (path === '/venue/trades')
        return {
          ok: true,
          data: {
            venueId: 'sim',
            asOf,
            test: true,
            value: [{ tradeId: 't1', symbol: 'BTC-PERP', price: rest.last, amount: '0.2', takerSide: 'buy', tradedAt: asOf }],
          },
        };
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
  rest.last = '60000';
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
const tapePrices = () =>
  [...host.querySelectorAll('[data-testid="perps-tape-row"]')].map((row) => row.textContent?.replace(/,/g, '').match(/\d{5}(\.\d+)?/)?.[0]);
const tapeReads = () => rest.calls.filter((p) => p === '/venue/trades').length;

async function mount() {
  await act(async () =>
    root.render(
      <BookColumn
        id="tape"
        market={MARKET as never}
        venueName="TEST venue"
        layers={{ toTicket: vi.fn(), lines: [], orderLines: [] } as never}
        only="tape"
      />,
    ),
  );
  await flush();
}

const venuePrint = (tradeId: string, price: string) => ({
  ch: 'trades',
  market: 'BTC-PERP',
  data: {
    type: 'trade',
    marketId: 'BTC-PERP',
    sequence: 1,
    price,
    quantity: '0.3',
    ts: '2026-12-04T03:00:01.000Z',
    kind: 'unknown',
    side: 'sell',
    tradeId,
  },
});
const status = (code: string) => ({ ch: 'trades', market: 'BTC-PERP', data: { type: 'status', code, marketId: 'BTC-PERP' } });

describe("the perp desk's tape", () => {
  it('opens one live stream, shows a print it sends at once, and stops reading the tape while the push is live', async () => {
    await mount();
    expect(tapePrices()).toEqual(['60000']);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const socket = FakeWebSocket.instances[0]!;
    expect(socket.url).toMatch(/\/ws\/stream$/);
    act(() => socket.onopen?.({}));
    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0]).toMatchObject({ op: 'subscribe', channels: expect.arrayContaining([{ ch: 'trades', market: 'BTC-PERP' }]) });
    act(() => socket.frame(venuePrint('t2', '60105')));
    expect(tapePrices()).toEqual(['60105', '60000']);
    const before = tapeReads();
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(tapeReads()).toBe(before);
  });

  it('a quiet market is live too: trades.live alone stops the reads', async () => {
    await mount();
    const socket = FakeWebSocket.instances[0]!;
    act(() => socket.onopen?.({}));
    act(() => socket.frame(status('trades.live')));
    const before = tapeReads();
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(tapeReads()).toBe(before);
    expect(tapePrices()).toEqual(['60000']);
  });

  it('when the push is unavailable, reads the tape again at once and every 2 s', async () => {
    await mount();
    const socket = FakeWebSocket.instances[0]!;
    act(() => socket.onopen?.({}));
    act(() => socket.frame(venuePrint('t2', '60105')));
    const before = tapeReads();
    rest.last = '60200';
    await act(async () => socket.frame(status('trades.unavailable')));
    await flush();
    expect(tapeReads()).toBe(before + 1);
    expect(tapePrices()).toEqual(['60200']);
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(tapeReads()).toBe(before + 2);
  });
});
