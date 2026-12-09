import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { SERVICE_BODY_DIGEST_HEADER, SERVICE_SIGNATURE_HEADER } from '@intafaced/contracts';
import { createMatchingClient, MATCHING_RESTING_ORDERS_PAGE, MatchingUnavailableError } from './matching-client.js';
import { decideMarketAction } from '../market-lifecycle.js';
import { createLifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { MarketStateSnapshot } from '@intafaced/exchange-contract';

/**
 * Empty ≠ failed ≠ zero.
 *
 * Matching GET /depth 404 is MarketNotFound (`engine.depth === null`), not a
 * live empty ladder. Fabricating `{ bids:[], asks:[], sequence:0 }` made a
 * listed market with no engine book look live. 200 empty arrays stay 200.
 * Engine down stays MatchingUnavailableError.
 */

const SECRET = 'matching-client-test-secret-at-least-32-chars';
const MARKET = '00000000-0000-4000-8000-000000000001';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Stub `fetch` with a fixed response, and capture what was requested. */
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

describe('submit — signed lifecycle proof body', () => {
  it('serializes the exact proof as an additive JSON field', async () => {
    const snapshot: MarketStateSnapshot = {
      marketId: MARKET,
      ruleVersion: 'rules-1',
      instrumentId: MARKET,
      instrumentVersion: 'instrument-1',
      state: 'OPEN',
      reasonCategory: 'NORMAL',
      reasonCode: 'trade.lifecycle.ready',
      effectiveAt: '2026-08-24T16:00:00.000Z',
      observedAt: '2026-08-24T16:00:00.000Z',
      lastGoodState: 'OPEN',
      allowedActions: ['PLACE'],
      transitionId: 'transition-1',
      evidenceRefs: ['evidence-1'],
    };
    const lifecycleProof = createLifecycleAdmissionProof(snapshot, decideMarketAction(snapshot, 'PLACE'), 'PLACE');
    let requestBody = '';
    let requestHeaders: NonNullable<RequestInit['headers']> | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requestBody = String(init?.body);
        requestHeaders = init?.headers;
        return new Response(
          JSON.stringify({ accepted: true, sequence: 1, fills: [], resting: null, rejected: null, cancellations: [], triggered: [] }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);

    await client.submit(MARKET, {
      orderId: 'order-1',
      accountId: 'account-1',
      type: 'limit',
      side: 'buy',
      qty: '1',
      price: '100',
      stopPrice: null,
      tif: 'GTC',
      lifecycleProof,
    });

    expect(JSON.parse(requestBody)).toMatchObject({ lifecycleProof });
    expect(JSON.stringify(JSON.parse(requestBody).lifecycleProof)).toBe(JSON.stringify(lifecycleProof));
    const headers = new Headers(requestHeaders);
    expect(headers.get(SERVICE_BODY_DIGEST_HEADER)).toBe(createHash('sha256').update(requestBody).digest('hex'));
    expect(headers.get(SERVICE_SIGNATURE_HEADER)).toBeTruthy();
  });
});

describe('submit — GTD expireAt', () => {
  it('forwards expireAt on a GTD submit — the client does not invent one', async () => {
    let requestBody = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requestBody = String(init?.body);
        return new Response(
          JSON.stringify({ accepted: true, sequence: 1, fills: [], resting: null, rejected: null, cancellations: [], triggered: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);
    await client.submit(MARKET, {
      orderId: 'order-gtd',
      accountId: 'account-1',
      type: 'limit',
      side: 'buy',
      qty: '1',
      price: '100',
      stopPrice: null,
      tif: 'GTD',
      expireAt: '2026-08-25T18:00:00.000Z',
    });
    expect(JSON.parse(requestBody)).toMatchObject({ tif: 'GTD', expireAt: '2026-08-25T18:00:00.000Z' });
  });
});

describe('amend — PATCH with AMEND proof and expected version', () => {
  it('binds the AMEND lifecycle proof and expectedVersion on the signed body', async () => {
    const snapshot: MarketStateSnapshot = {
      marketId: MARKET,
      ruleVersion: 'rules-1',
      instrumentId: MARKET,
      instrumentVersion: 'instrument-1',
      state: 'OPEN',
      reasonCategory: 'NORMAL',
      reasonCode: 'trade.lifecycle.ready',
      effectiveAt: '2026-08-24T16:00:00.000Z',
      observedAt: '2026-08-24T16:00:00.000Z',
      lastGoodState: 'OPEN',
      allowedActions: ['AMEND'],
      transitionId: 'transition-1',
      evidenceRefs: ['evidence-1'],
    };
    const lifecycleProof = createLifecycleAdmissionProof(snapshot, decideMarketAction(snapshot, 'AMEND'), 'AMEND');
    let requestBody = '';
    let requestUrl = '';
    let requestMethod = '';
    let requestHeaders: NonNullable<RequestInit['headers']> | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requestUrl = String(input);
        requestMethod = String(init?.method);
        requestBody = String(init?.body);
        requestHeaders = init?.headers;
        return new Response(
          JSON.stringify({
            accepted: true,
            orderId: 'order-1',
            sequence: 1,
            version: 2,
            priority: 'retained',
            fills: [],
            resting: null,
            rejected: null,
            cancellations: [],
            triggered: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);

    const result = await client.amend(MARKET, 'order-1', {
      expectedVersion: 1,
      qty: '1',
      lifecycleProof,
    });

    expect(requestMethod).toBe('PATCH');
    expect(requestUrl).toContain(`/markets/${MARKET}/orders/order-1`);
    expect(JSON.parse(requestBody)).toMatchObject({ expectedVersion: 1, qty: '1', lifecycleProof });
    expect(JSON.parse(requestBody).lifecycleProof.action).toBe('AMEND');
    const headers = new Headers(requestHeaders);
    expect(headers.get(SERVICE_BODY_DIGEST_HEADER)).toBe(createHash('sha256').update(requestBody).digest('hex'));
    expect(result).toMatchObject({ accepted: true, priority: 'retained', version: 2 });
  });
});

describe('submit — reduceOnly', () => {
  it('forwards reduceOnly on the signed body — the client does not invent a mark', async () => {
    let requestBody = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requestBody = String(init?.body);
        return new Response(
          JSON.stringify({ accepted: true, sequence: 1, fills: [], resting: null, rejected: null, cancellations: [], triggered: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);
    await client.submit(MARKET, {
      orderId: 'order-ro',
      accountId: 'account-1',
      type: 'limit',
      side: 'sell',
      qty: '1',
      price: '100',
      stopPrice: null,
      tif: 'GTC',
      reduceOnly: true,
    });
    expect(JSON.parse(requestBody)).toMatchObject({ tif: 'GTC', reduceOnly: true });
    expect(JSON.parse(requestBody).price).toBe('100');
  });
});

describe('submit tif PO', () => {
  it('forwards tif PO and the caller price — the client does not invent a price', async () => {
    let requestBody = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requestBody = String(init?.body);
        return new Response(
          JSON.stringify({ accepted: true, sequence: 1, fills: [], resting: null, rejected: null, cancellations: [], triggered: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);
    await client.submit(MARKET, {
      orderId: 'order-po',
      accountId: 'account-1',
      type: 'limit',
      side: 'buy',
      qty: '1',
      price: '100',
      stopPrice: null,
      tif: 'PO',
    });
    expect(JSON.parse(requestBody)).toMatchObject({ tif: 'PO', price: '100' });
    expect(JSON.parse(requestBody).price).toBe('100');
  });
});

describe('massCancel — matching POST, owner is accountId, no session', () => {
  it('POSTs { accountId } and never sends a session', async () => {
    let requestUrl = '';
    let requestMethod = '';
    let requestBody = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requestUrl = String(input);
        requestMethod = String(init?.method);
        requestBody = String(init?.body);
        return new Response(
          JSON.stringify({
            accepted: true,
            accountId: 'desk',
            cancellations: [
              { orderId: '11111111-1111-4111-8111-111111111111', accountId: 'desk', remainingQty: '1', sequence: 2, reason: 'requested' },
            ],
            rejected: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);
    const result = await client.massCancel(MARKET, { accountId: 'desk' });
    expect(requestMethod).toBe('POST');
    expect(requestUrl).toBe(`http://matching:4005/markets/${MARKET}/orders/mass-cancel`);
    expect(JSON.parse(requestBody)).toEqual({ accountId: 'desk' });
    expect(JSON.parse(requestBody)).not.toHaveProperty('sessionId');
    expect(result.accepted).toBe(true);
    expect(result.cancellations).toHaveLength(1);
    expect(result.rejected).toBeNull();
  });
});
