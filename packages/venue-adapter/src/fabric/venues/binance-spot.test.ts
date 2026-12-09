import { describe, expect, it } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { VenueUnavailableError } from '@intafaced/venue-contracts';
import { BinanceSpotMarketData } from './binance-spot.js';
import { AsyncFrameQueue, type HttpPort, type HttpResponse, type StreamHandle, type StreamPort } from '../transport.js';

// ════════════════════════════════════════════════════════════════════════════
// FAKE TRANSPORT
//
// The cases worth testing are the ones a healthy venue never produces on
// demand: a dropped depth update, a 429 with a Retry-After, a REST snapshot
// lagging its own websocket. You cannot ask the real venue for any of them.
// ════════════════════════════════════════════════════════════════════════════

class FakeHttp implements HttpPort {
  readonly requests: string[] = [];
  #responses: HttpResponse[] = [];

  queue(body: unknown, status = 200, headers: Record<string, string> = {}): this {
    this.#responses.push({
      status,
      body,
      header: (name) => headers[name] ?? headers[name.toLowerCase()] ?? null,
    });
    return this;
  }

  async get(url: string): Promise<HttpResponse> {
    this.requests.push(url);
    return this.#next(url);
  }

  async post(url: string): Promise<HttpResponse> {
    this.requests.push(`POST ${url}`);
    return this.#next(url);
  }

  async delete(url: string): Promise<HttpResponse> {
    this.requests.push(`DELETE ${url}`);
    return this.#next(url);
  }

  async #next(url: string): Promise<HttpResponse> {
    const next = this.#responses.shift();
    if (!next) throw new Error(`FakeHttp had no queued response for ${url}`);
    return next;
  }
}

class FakeStream implements StreamPort {
  readonly opened: string[] = [];
  readonly queues: AsyncFrameQueue<unknown>[] = [];
  closed = 0;

  async open(url: string): Promise<StreamHandle> {
    this.opened.push(url);
    const queue = new AsyncFrameQueue<unknown>();
    this.queues.push(queue);
    return {
      messages: queue,
      close: async () => {
        this.closed += 1;
        queue.close();
      },
    };
  }

  /** The socket for the Nth `open` call. */
  socket(index = 0): AsyncFrameQueue<unknown> {
    return this.queues[index]!;
  }
}

function adapter(http: FakeHttp, stream: FakeStream, clock: () => number = () => 1_000_000) {
  return new BinanceSpotMarketData({
    http,
    stream,
    clock,
    restBase: 'https://rest.test',
    wsBase: 'wss://ws.test',
  });
}

// ════════════════════════════════════════════════════════════════════════════

describe('BinanceSpotMarketData — public data, no credentials', () => {
  it('normalises markets, with the tick as a SIZE and fees marked indicative', async () => {
    const http = new FakeHttp().queue({
      symbols: [
        {
          symbol: 'BTCUSDT',
          status: 'TRADING',
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          filters: [
            { filterType: 'PRICE_FILTER', tickSize: '0.01' },
            { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001', maxQty: '9000' },
            { filterType: 'NOTIONAL', minNotional: '5' },
          ],
        },
        {
          symbol: 'DEADUSDT',
          status: 'BREAK',
          baseAsset: 'DEAD',
          quoteAsset: 'USDT',
          filters: [
            { filterType: 'PRICE_FILTER', tickSize: '0.01' },
            { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001', maxQty: '9000' },
            { filterType: 'NOTIONAL', minNotional: '5' },
          ],
        },
      ],
    });

    const markets = await adapter(http, new FakeStream()).markets();

    expect(markets).toHaveLength(2);
    const btc = markets[0]!;
    expect(btc.symbol).toBe('BTC/USDT');
    expect(btc.venueSymbol).toBe('BTCUSDT');
    expect(btc.active).toBe(true);
    expect(formatAmount(btc.precision.price)).toBe('0.01');
    expect(formatAmount(btc.limits.minCost)).toBe('5');
    // Published defaults, not this account's rates — the flag travels with them.
    expect(btc.fees).toEqual({ makerBps: 10, takerBps: 10, indicative: true });

    // A halted market is marked inactive rather than dropped, so a caller can
    // say WHY there is no liquidity instead of showing an empty list.
    expect(markets[1]!.active).toBe(false);
  });

  it('refuses a symbol missing PRICE_FILTER, LOT_SIZE, or NOTIONAL/MIN_NOTIONAL instead of inventing a tick or a zero minimum', async () => {
    const trading = (symbol: string, base: string, filters: Record<string, unknown>[]): Record<string, unknown> => ({
      symbol,
      status: 'TRADING',
      baseAsset: base,
      quoteAsset: 'USDT',
      filters,
    });
    const price = (tickSize: string) => ({ filterType: 'PRICE_FILTER', tickSize });
    const lot = (stepSize: string, minQty: string) => ({
      filterType: 'LOT_SIZE',
      stepSize,
      minQty,
      maxQty: '9000',
    });
    const notional = (minNotional: string, filterType: 'NOTIONAL' | 'MIN_NOTIONAL' = 'NOTIONAL') => ({
      filterType,
      minNotional,
    });

    const http = new FakeHttp().queue({
      symbols: [
        trading('BTCUSDT', 'BTC', [price('0.01'), lot('0.00001', '0.00001'), notional('5')]),
        trading('ETHUSDT', 'ETH', [lot('0.0001', '0.0001'), notional('5')]),
        trading('SOLUSDT', 'SOL', [price('0.01'), notional('5')]),
        trading('XRPUSDT', 'XRP', [price('0.0001'), lot('0.1', '0.1')]),
        trading('ADAUSDT', 'ADA', [price('0.0001'), lot('0.1', '1'), notional('10', 'MIN_NOTIONAL')]),
      ],
    });

    const markets = await adapter(http, new FakeStream()).markets();
    const symbols = markets.map((market) => market.symbol);

    expect(symbols).toEqual(['BTC/USDT', 'ADA/USDT']);

    const btc = markets[0]!;
    expect(btc.active).toBe(true);
    expect(formatAmount(btc.precision.price)).toBe('0.01');
    expect(formatAmount(btc.precision.amount)).toBe('0.00001');
    expect(formatAmount(btc.limits.minAmount)).toBe('0.00001');
    expect(formatAmount(btc.limits.minCost)).toBe('5');

    const ada = markets[1]!;
    expect(ada.active).toBe(true);
    expect(formatAmount(ada.precision.price)).toBe('0.0001');
    expect(formatAmount(ada.precision.amount)).toBe('0.1');
    expect(formatAmount(ada.limits.minAmount)).toBe('1');
    expect(formatAmount(ada.limits.minCost)).toBe('10');

    for (const market of markets) {
      expect(formatAmount(market.precision.price)).not.toBe('0.00000001');
      expect(formatAmount(market.precision.amount)).not.toBe('0.00000001');
      expect(market.limits.minAmount).not.toBe(0n);
      expect(market.limits.minCost).not.toBe(0n);
    }

    const blank = new FakeHttp().queue({
      symbols: [trading('ETHUSDT', 'ETH', [lot('0.0001', '0.0001'), notional('5')])],
    });
    try {
      await adapter(blank, new FakeStream()).markets();
      expect.unreachable('a TRADING symbol missing PRICE_FILTER must be refused');
    } catch (error) {
      expect(error).toBeInstanceOf(VenueUnavailableError);
      expect((error as VenueUnavailableError).venueId).toBe('binance-spot');
      expect((error as VenueUnavailableError).reason).toBe('malformed');
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// THE TRADING HALF — loud, not plausible
// ════════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════════
// END TO END — the whole fabric on a fake venue
// ════════════════════════════════════════════════════════════════════════════
