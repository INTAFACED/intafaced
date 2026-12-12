import { describe, expect, it, vi } from 'vitest';
import { createTradeHttpMarkSource } from './trade-http-mark.js';
import { NOTIFY_PRICE_SOURCE_UNAVAILABLE } from './types.js';
import type { MarkQuote } from './types.js';

const MARKET_ID = '11111111-1111-1111-1111-111111111111';
const NOW = new Date('2026-10-31T12:00:00Z');
const REFUSED: MarkQuote = { kind: 'unavailable', reason: 'refused', detail: NOTIFY_PRICE_SOURCE_UNAVAILABLE };

function tradeSource(ticker: Record<string, unknown> | null) {
  const tickerReads: string[] = [];
  const fetchImpl = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/v1/markets?limit=')) return new Response(JSON.stringify([{ id: MARKET_ID, symbol: 'BTC/USDT' }]), { status: 200 });
    tickerReads.push(u);
    return new Response(JSON.stringify(ticker === null ? null : { ...ticker, timestamp: NOW.getTime() }), { status: 200 });
  }) as typeof fetch;
  return { marks: createTradeHttpMarkSource({ baseUrl: 'http://trade.test', fetchImpl, marketsLimit: 100 }), tickerReads };
}

describe('trade ticker MarkSource by side', () => {
  it.each([
    ['bid', { ask: '101', last: '100' }],
    ['ask', { bid: '99', last: '100' }],
    ['last', { bid: '99', ask: '101' }],
  ] as const)('a ticker without %s refuses by code and does not fall back', async (side, ticker) => {
    const { marks } = tradeSource(ticker);
    expect((await marks.quoteBook!(MARKET_ID, [side], NOW)).sides.get(side)).toEqual(REFUSED);
    expect((await marks.quote(MARKET_ID, NOW)).kind).toBe('ok');
  });

  it('quoteBook reads the mark and the sides from one ticker body: the mark is the exact mid of that bid and ask', async () => {
    const { marks, tickerReads } = tradeSource({ bid: '99', ask: '101.5', last: '100.25' });
    const book = await marks.quoteBook!(MARKET_ID, ['bid', 'ask', 'last'], NOW);
    expect(tickerReads).toHaveLength(1);
    expect(book.mark).toEqual({ kind: 'ok', price: '100.25', at: NOW });
    expect([book.sides.get('bid'), book.sides.get('ask'), book.sides.get('last')]).toEqual([
      { kind: 'ok', price: '99', at: NOW },
      { kind: 'ok', price: '101.5', at: NOW },
      { kind: 'ok', price: '100.25', at: NOW },
    ]);
    await marks.quote(MARKET_ID, NOW);
    await marks.quoteBook!(MARKET_ID, ['bid'], NOW);
    expect(tickerReads).toHaveLength(3);
  });
});
