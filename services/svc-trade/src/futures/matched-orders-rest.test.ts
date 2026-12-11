import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { attachMatchedOrderRoutes, type FuturesOrderWire, type MatchedOrdersRestDeps } from './matched-orders-rest.js';
import { MatchedOrderError } from './matched-orders.js';
import type { ReverseInput, ReverseView } from './reverse.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const principal = { userId: USER, scopes: ['trade:read', 'trade:write'], tier: 2 } as unknown as Principal;

const order: FuturesOrderWire = {
  orderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  marketId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  clientOrderId: 'open:jd:1',
  userId: USER,
  side: 'buy',
  type: 'limit',
  qty: '0.01',
  limitPrice: '65000',
  markPrice: '65010',
  bandLow: '61759.5',
  bandHigh: '68260.5',
  holdAmount: '65',
  filledQty: '0',
  appliedAmount: '0',
  releasedAmount: '0',
  feesPaid: '0',
  status: 'open',
  refusalCode: null,
  reduceOnly: false,
  positionId: null,
  bankruptcyPrice: null,
  origin: 'user',
  originRef: null,
  orderLabel: null,
};

async function app(deps: MatchedOrdersRestDeps, opts: { signedIn?: boolean; jurisdiction?: boolean } = {}) {
  const server = Fastify();
  attachMatchedOrderRoutes(server, deps, {
    requirePrincipal: (_req, reply) => {
      if (opts.signedIn === false) {
        void reply.code(401).send({ error: 'trade.unauthenticated' });
        return null;
      }
      return principal;
    },
    requireTradeJurisdiction: (_req, reply) => {
      if (opts.jurisdiction === false) {
        void reply.code(403).send({ error: 'trade.jurisdiction' });
        return false;
      }
      return true;
    },
    regionOf: () => 'EU',
    sendDomainError: () => null,
  });
  await server.ready();
  return server;
}

const body = {
  symbol: 'BTC/USDT:USDT',
  side: 'buy',
  type: 'limit',
  amount: '0.01',
  price: '65000',
  leverage: '5',
  clientOrderId: 'desk-1',
};

describe('futures orders through the book: REST', () => {













  describe('a take profit and stop loss on an opening order (J-derivatives-03 #4)', () => {
    const protection = {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      symbol: 'BTC/USDT:USDT',
      clientOrderId: 'desk-1',
      side: 'buy' as const,
      takeProfit: '70000',
      stopLoss: '60000',
      status: 'waiting' as const,
      armedQuantity: '0',
      takeProfitClientOrderId: null,
      stopLossClientOrderId: null,
      createdAt: '2026-10-23T00:00:00.000Z',
      updatedAt: '2026-10-23T00:00:00.000Z',
    };

    it('is recorded before the order is placed, and answered with it', async () => {
      const calls: string[] = [];
      const server = await app({
        place: async () => {
          calls.push('place');
          return order;
        },
        entryProtection: {
          record: async (userId, input) => {
            calls.push('record');
            expect({ userId, ...input }).toEqual({
              userId: USER,
              symbol: 'BTC/USDT:USDT',
              side: 'buy',
              reduceOnly: false,
              clientOrderId: 'desk-1',
              takeProfit: '70000',
              stopLoss: '60000',
            });
            return protection;
          },
        },
      });
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/futures/orders',
        payload: { ...body, takeProfit: '70000', stopLoss: '60000' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ...order, protection });
      expect(calls).toEqual(['record', 'place']);
    });

    it('a refused protection places nothing; an order with none never asks', async () => {
      let placed = 0;
      const server = await app({
        place: async () => {
          placed += 1;
          return order;
        },
        entryProtection: {
          record: async (_u, input) => {
            if (input.takeProfit === undefined) throw new Error('asked without a protection');
            throw new MatchedOrderError('takeProfit is on the wrong side of the mark', 'trade.protection_wrong_side', 400);
          },
        },
      });
      const refused = await server.inject({ method: 'POST', url: '/api/v1/futures/orders', payload: { ...body, takeProfit: '60000' } });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({ error: 'trade.protection_wrong_side' });
      expect(placed).toBe(0);
      const plain = await server.inject({ method: 'POST', url: '/api/v1/futures/orders', payload: body });
      expect(plain.json()).toEqual(order);
      expect(placed).toBe(1);
    });

    it('unwired is 503 with nothing placed, and the split door refuses it in words', async () => {
      let placed = 0;
      const server = await app({
        place: async () => {
          placed += 1;
          return order;
        },
        placeSplit: async () => {
          placed += 1;
          return { parts: 1, orders: [order], stopped: null };
        },
      });
      const unwired = await server.inject({ method: 'POST', url: '/api/v1/futures/orders', payload: { ...body, stopLoss: '60000' } });
      expect(unwired.statusCode).toBe(503);
      expect(unwired.json()).toMatchObject({ error: 'trade.entry_protection_unmounted' });
      const split = await server.inject({ method: 'POST', url: '/api/v1/futures/orders/split', payload: { ...body, takeProfit: '70000' } });
      expect(split.statusCode).toBe(400);
      expect(split.json()).toMatchObject({ error: 'trade.entry_protection_split_unsupported' });
      expect(placed).toBe(0);
    });
  });
  describe('one-tap reverse (J-derivatives-03 #9)', () => {
    const view = { clientRequestId: 'reverse:1', status: 'done' } as ReverseView;

    it('passes the position, the request id, the accepted tier, the signed account and the edge region', async () => {
      const seen: { userId: string; input: ReverseInput; region: string | null | undefined }[] = [];
      const server = await app({
        reverse: async (p, input, context) => {
          seen.push({ userId: p.userId, input, region: context.region });
          return view;
        },
      });
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/positions/pos-1/reverse',
        payload: { clientRequestId: ' reverse:1 ', confirmTier: 2 },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(view);
      expect(seen).toEqual([{ userId: USER, input: { positionId: 'pos-1', clientRequestId: 'reverse:1', confirmTier: 2 }, region: 'EU' }]);
    });

    it('a missing request id or a malformed tier never reaches the service; a typed refusal keeps its code', async () => {
      let calls = 0;
      const server = await app({
        reverse: async () => {
          calls += 1;
          throw new MatchedOrderError('one-way', 'trade.futures_one_way_flip_refused', 409);
        },
      });
      const missing = await server.inject({ method: 'POST', url: '/api/v1/positions/pos-1/reverse', payload: {} });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().error).toBe('trade.client_request_id_required');
      const tier = await server.inject({
        method: 'POST',
        url: '/api/v1/positions/pos-1/reverse',
        payload: { clientRequestId: 'r', confirmTier: '2' },
      });
      expect(tier.json().error).toBe('trade.confirm_tier_invalid');
      expect(calls).toBe(0);
      const refused = await server.inject({ method: 'POST', url: '/api/v1/positions/pos-1/reverse', payload: { clientRequestId: 'r' } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toBe('trade.futures_one_way_flip_refused');
    });

    it('unwired is 503, signed out 401, and the jurisdiction gate holds it back', async () => {
      const unwired = await (
        await app({})
      ).inject({ method: 'POST', url: '/api/v1/positions/p/reverse', payload: { clientRequestId: 'r' } });
      expect(unwired.statusCode).toBe(503);
      const reverse = async () => view;
      expect(
        (await (await app({ reverse }, { signedIn: false })).inject({ method: 'POST', url: '/api/v1/positions/p/reverse' })).statusCode,
      ).toBe(401);
      expect(
        (await (await app({ reverse }, { jurisdiction: false })).inject({ method: 'POST', url: '/api/v1/positions/p/reverse' })).statusCode,
      ).toBe(403);
    });
  });
});
