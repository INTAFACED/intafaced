import { vi } from 'vitest';
import { createTradeHttpMarkSource } from './trade-http-mark.js';
import { createVenueHttpMarkSource } from './venue-http-mark.js';

const TRADE = 'http://trade.test';
export const TEST_MARKETS_LIMIT = 100;

export type TestExchange = {
  /** Our own markets, id to symbol. Null: the list cannot be read. */
  own: Record<string, string> | null;
  /** The exchange's rows by its own symbol. Null: the exchange cannot be read. */
  venue: Record<string, Record<string, unknown>> | null;
  asOf?: Date;
};

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** svc-trade as it answers today: the exchange's prices are there, and the ticker of our own book fails every time. */
export function testExchange(
  world: TestExchange,
  {
    marketsLimit = TEST_MARKETS_LIMIT,
    tickersCacheMs,
    clock,
  }: { marketsLimit?: number; tickersCacheMs?: number; clock?: () => number } = {},
) {
  const asked: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const path = String(input).slice(TRADE.length);
    asked.push(path);
    if (path === `/api/v1/markets?limit=${TEST_MARKETS_LIMIT}`)
      return world.own ? answer(Object.entries(world.own).map(([id, symbol]) => ({ id, symbol }))) : answer('limit required', 400);
    if (world.venue && path === '/api/v1/venue/market-states')
      return answer({ value: { markets: Object.keys(world.venue).map((symbol) => ({ symbol })) } });
    if (world.venue && path === '/api/v1/venue/tickers')
      return answer({ value: world.venue, ...(world.asOf ? { asOf: world.asOf.toISOString() } : {}) });
    return answer({ code: 'ExchangeNotAvailable', intafacedCode: 'trade.matching_unavailable' }, 502);
  });
  const venue = createVenueHttpMarkSource({ baseUrl: TRADE, fetchImpl, tickersCacheMs, clock });
  return { venue, marks: createTradeHttpMarkSource({ baseUrl: `${TRADE}/`, venue, fetchImpl, marketsLimit }), asked, fetchImpl };
}
