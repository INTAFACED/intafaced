import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMatchingClient, MATCHING_RESTING_ORDERS_PAGE, MatchingUnavailableError } from './matching-client.js';

const SECRET = 'matching-client-test-secret-at-least-32-chars';
const MARKET = '00000000-0000-4000-8000-000000000001';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(response: Response | (() => never)) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      calls.push(String(input));
      if (typeof response === 'function') response();
      return response;
    }),
  );
  return calls;
}

describe('depth — 404 is no book, not a live empty ladder', () => {




  it('a 200 whose body is not JSON is unavailable, not a raw parse error', async () => {
    stubFetch(new Response('<html>gateway</html>', { status: 200 }));
    const client = createMatchingClient('http://matching:4005', SECRET);

    await expect(client.depth(MARKET, 1)).rejects.toMatchObject({ code: 'trade.matching_unavailable' });
  });


});

describe('listOrders — non-destructive liveness', () => {


  it('asks matching for a page: a bare read is refused by matching with resting_orders_limit_unset', async () => {
    const calls = stubFetch(new Response(JSON.stringify({ marketId: MARKET, orders: [] }), { status: 200 }));
    const client = createMatchingClient('http://matching:4005', SECRET);

    await client.listOrders(MARKET);

    expect(calls[0]).toContain(`/markets/${MARKET}/orders?limit=${MATCHING_RESTING_ORDERS_PAGE}`);
  });

  it('a full page that does not hold the order cannot prove it is absent', async () => {
    const row = (orderId: string) => ({ marketId: MARKET, orderId, accountId: '', kind: 'book', side: 'buy', price: '1', remaining: '1' });
    const full = Array.from({ length: MATCHING_RESTING_ORDERS_PAGE }, (_, i) => row(`o-${i}`));
    const respond = () => new Response(JSON.stringify({ marketId: MARKET, orders: full }), { status: 200 });
    stubFetch(respond());
    const client = createMatchingClient('http://matching:4005', SECRET);

    await expect(client.listOrders(MARKET, 'not-there')).rejects.toBeInstanceOf(MatchingUnavailableError);
    stubFetch(respond());
    await expect(client.listOrders(MARKET)).rejects.toBeInstanceOf(MatchingUnavailableError);
    stubFetch(respond());
    await expect(client.listOrders(MARKET, 'o-7')).resolves.toMatchObject({ marketId: MARKET });
  });


});







