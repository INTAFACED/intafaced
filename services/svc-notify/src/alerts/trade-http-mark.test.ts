import { describe, expect, it, vi } from 'vitest';
import { createTradeHttpMarkSource, midDecimalString, priceFromTicker } from './trade-http-mark.js';

const MARKET_ID = '11111111-1111-1111-1111-111111111111';
const SYMBOL = 'BTC/USDT';
const MARKETS_LIMIT = 100;

function isMarketsList(url: string): boolean {
  return url.includes('/api/v1/markets?limit=');
}

describe('midDecimalString / priceFromTicker (no invent)', () => {

  it('keeps the half tick of an odd bid+ask sum instead of answering the bid (#10281)', () => {
    expect(midDecimalString('100', '101')).toBe('100.5');
    expect(midDecimalString('100.01', '100.02')).toBe('100.015');
    expect(midDecimalString('0.1', '0.2')).toBe('0.15');
    expect(midDecimalString('0.01', '0.02')).toBe('0.015');
    expect(priceFromTicker({ bid: '100', ask: '101', last: '99' })).toEqual({
      price: '100.5',
      quality: 'mid',
    });
  });

});


describe('createTradeHttpMarkSource', () => {

  it('a 200 JSON null ticker returns the unavailable refusal and does not throw', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const u = String(url);
      if (isMarketsList(u)) {
        return new Response(JSON.stringify([{ id: MARKET_ID, symbol: SYMBOL }]), { status: 200 });
      }
      return new Response(JSON.stringify(null), { status: 200 });
    }) as typeof fetch;

    const marks = createTradeHttpMarkSource({
      baseUrl: 'http://trade.test',
      fetchImpl,
      marketsLimit: MARKETS_LIMIT,
    });
    const q = await marks.quote(MARKET_ID);
    expect(q).toEqual({
      kind: 'unavailable',
      reason: 'stale',
      detail: 'trade ticker has no usable bid/ask/last',
    });
  });






});
