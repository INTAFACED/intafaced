// @vitest-environment happy-dom
// The desk contract's quotes slice, end to end in the browser's code: the panel, its state, REST markets.quotes and
// the market-data frames, all through the one adapter. The back end's answers are our services' own shapes
// (svc-trade's venue tickers and market states, svc-ws's multiplexed frames on the tab's real live-market client).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketsQuotesResponse } from '@intafaced/contracts/desk-api-routes.generated';
import { venueMarketStatesSchema, type VenueMarketStates, type VenueTickersRead } from '@intafaced/contracts/trade-venue-door';
import { createLiveMarket } from '../../../../features/trade/venue/live-market';
import type { SocketLike } from '../../../../shared/live-socket';
import { framesFromLive, quotesFromVenue, type DeskQuotesBackend, type MarketStatuses } from './desk-quotes-adapter';
import { DeskQuotes } from './DeskQuotes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = '2026-12-07T00:00:00.000Z';
const row = (symbol: string, over: Partial<VenueTickersRead['value'][string]> = {}) => ({
  symbol,
  last: null,
  high: '110',
  low: '90',
  baseVolume: '10',
  quoteVolume: '1000',
  bid: '99.5',
  ask: '100.5',
  spread: '1',
  mark: '100',
  open: '80',
  ...over,
});
const tickers: VenueTickersRead = {
  venueId: 'hyperliquid',
  asOf: AS_OF,
  test: true,
  value: { 'BTC-PERP': row('BTC-PERP'), 'ETH-PERP': row('ETH-PERP', { mark: '50', open: '50' }) },
};
const states: MarketStatuses = { value: { markets: [{ symbol: 'ETH-PERP', status: 'halted' }] } };
/** The backend's full market-states answer around the statuses the panel reads. */
const statesRead = (): VenueMarketStates =>
  venueMarketStatesSchema.parse({
    venueId: 'hyperliquid',
    asOf: AS_OF,
    value: {
      venue: { id: 'hyperliquid', displayName: 'Test venue' },
      test: true,
      markets: [
        {
          symbol: 'ETH-PERP',
          kind: 'perpetual',
          baseAsset: 'ETH',
          quoteAsset: 'USDC',
          tickSize: '0.1',
          lotSize: '0.001',
          status: 'halted',
          session: { known: false },
          listing: { opensAt: AS_OF, delistsAt: null, routing: 'show', open: true, delisted: false },
        },
      ],
    },
  });

class FakeSocket implements SocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  readonly sent: Record<string, unknown>[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {}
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

describe('the quotes adapter', () => {
  it('answers markets.quotes from svc-trade, every absent field null and the contract parsing it', () => {
    const quotes = quotesFromVenue(tickers, states, ['BTC-PERP', 'ETH-PERP', 'NOPE-PERP']);
    expect(marketsQuotesResponse.safeParse(quotes).success).toBe(true);
    expect(quotes.results.map((q) => q.symbol)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const [btc, eth] = quotes.results;
    expect(btc).toMatchObject({
      lastTradePrice: '100',
      bidPrice: '99.5',
      askPrice: '100.5',
      previousClose: '80',
      bidSize: null,
      askSize: null,
      tradingHalted: null,
      state: null,
      updatedAt: AS_OF,
    });
    expect(eth).toMatchObject({ tradingHalted: true, state: 'halted' });
  });

  it('turns svc-ws book, trade and candle updates into contract frames', () => {
    expect(framesFromLive('BTC-PERP', { ch: 'book', bids: [['99', '2']], asks: [['101', '3']], at: 5 })).toEqual([
      {
        kind: 'quote',
        symbol: 'BTC-PERP',
        time: 5,
        bidPrice: '99',
        bidSize: '2',
        askPrice: '101',
        askSize: '3',
        lastTradePrice: null,
        previousClose: null,
        volume: null,
      },
    ]);
    const print = { tradeId: 't1', price: '101.5', amount: '0.2', takerSide: 'buy' as const, tradedAt: '2026-12-07T00:00:01.000Z' };
    expect(framesFromLive('BTC-PERP', { ch: 'trades', prints: [print], at: 6 })[0]).toMatchObject({
      kind: 'trade',
      price: '101.5',
      size: '0.2',
      side: 'buy',
      time: Date.parse(print.tradedAt),
    });
    expect(
      framesFromLive('BTC-PERP', { ch: 'candles', candle: { t: 0, o: '1', h: '2', l: '1', c: '2', v: '3' }, at: 7 }, '1m')[0],
    ).toMatchObject({ kind: 'candle', vwap: null, count: null });
  });
});

describe('the quotes panel', () => {
  let root: Root;
  let host: HTMLElement;
  let sockets: FakeSocket[];
  beforeEach(() => {
    sockets = [];
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  const cells = (symbol: string) => [...host.querySelectorAll(`tr[data-symbol="${symbol}"] td`)].map((td) => td.textContent);
  const liveOf = (symbol: string) => host.querySelector(`tr[data-symbol="${symbol}"]`)?.getAttribute('data-live');

  it('shows the REST snapshot, then moves on market-data frames, and says delayed when the stream drops', async () => {
    const live = createLiveMarket(() => 'ws://test/ws/stream', {
      open: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      lingerMs: 0,
      now: () => Date.parse(AS_OF) + 1_000,
    });
    const backend: DeskQuotesBackend = {
      tickers: async () => ({ ok: true, data: tickers }),
      marketStates: async () => ({ ok: true, data: statesRead() }),
      live,
    };
    await act(async () => root.render(<DeskQuotes symbols={['BTC-PERP', 'ETH-PERP']} backend={backend} />));
    expect(cells('BTC-PERP')).toEqual(['100', '+25.00%', '99.5', '100.5']);
    expect(host.querySelector('tr[data-symbol="ETH-PERP"] th')?.textContent).toContain('halted');
    expect(liveOf('BTC-PERP')).toBe('no');

    const socket = sockets[0]!;
    await act(async () => {
      socket.onopen?.({});
      socket.ackAll();
    });
    expect(socket.sent.find((s) => s.op === 'subscribe')?.channels).toEqual(
      expect.arrayContaining([
        { ch: 'book', market: 'BTC-PERP' },
        { ch: 'trades', market: 'BTC-PERP' },
      ]),
    );
    await act(async () => {
      socket.frame({
        ch: 'book',
        market: 'BTC-PERP',
        data: { type: 'snapshot', marketId: 'BTC-PERP', sequence: 1, bids: [['101', '4']], asks: [['102', '5']] },
      });
      socket.frame({
        ch: 'trades',
        market: 'BTC-PERP',
        data: { type: 'trade', tradeId: 'v-1', price: '101.5', quantity: '0.1', side: 'sell', ts: '2099-01-01T00:00:00.000Z' },
      });
    });
    expect(cells('BTC-PERP')).toEqual(['101.5', '+26.88%', '101', '102']);
    expect(liveOf('BTC-PERP')).toBe('yes');

    await act(async () => socket.onclose?.({}));
    expect(liveOf('BTC-PERP')).toBe('no');
    expect(cells('BTC-PERP')[0]).toBe('101.5');
  });

  it('says so when the quotes read is refused', async () => {
    const backend: DeskQuotesBackend = {
      tickers: async () => ({ ok: false, reason: 'unreachable', message: 'svc-trade did not answer' }),
      marketStates: async () => ({ ok: false, reason: 'unreachable', message: 'svc-trade did not answer' }),
      live: createLiveMarket(() => null),
    };
    await act(async () => root.render(<DeskQuotes symbols={['BTC-PERP']} backend={backend} />));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Quotes are unavailable: svc-trade did not answer');
    expect(cells('BTC-PERP')).toEqual(['–', '–', '–', '–']);
  });
});
