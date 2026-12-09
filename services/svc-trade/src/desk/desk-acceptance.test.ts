import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { Principal } from '@intafaced/auth';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, PUBLISHED_TEST_FEE_SCHEDULE } from '../spot/testing.js';
import { registerPrivateRest, type PrivateRestDeps } from '../private-rest.js';
import type { PlaceOrderInput } from '../spot/trade-service.js';
import { sqlIcebergDisplay, TRADE_ICEBERG_DISPLAY_INVALID } from '../spot/iceberg-door.js';
import { type Market } from '../spot/types.js';
import { withIcebergPlace } from '../spot/iceberg-place.js';
import { withBracketPlace } from '../spot/bracket-place.js';
import { withOcoPlace } from '../spot/oco-place.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredTradeService = layeredTradeService(withIcebergPlace, withBracketPlace, withOcoPlace);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');
  const url = new URL(raw);
  if (url.pathname === '/test') url.pathname = '/intafaced_test';
  return url.toString();
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const SECRET = 'a-trade-private-rest-edge-secret-long-enough';

describe('desk acceptance (shared test postgres)', () => {
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let matching: StubMatching;
  let trade: TradeService;
  let btc: Market;
  let scaleMarket: Market;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: testDatabaseUrl(), migrations });
    sql = db.sql;
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.order_iceberg_display, trade.scale_groups, trade.fills, trade.orders,
               trade.algo_parents, trade.otc_desk_quotes, trade.markets
      RESTART IDENTITY CASCADE
    `;
    ledger = new MemoryLedger();
    matching = new StubMatching();
    trade = new LayeredTradeService(sql, tradeLedgerOver(ledger), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
    });
    btc = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: parseAmount('0.01'),
      lotSize: parseAmount('0.001'),
      minQty: parseAmount('0.001'),
      maxQty: parseAmount('1000'),
      minNotional: parseAmount('0.01'),
      makerBps: 10,
      takerBps: 20,
    });
    scaleMarket = await trade.listMarket({
      symbol: 'SCALE/USDT',
      baseAsset: 'SCALE',
      quoteAsset: 'USDT',
      tickSize: parseAmount('1'),
      lotSize: parseAmount('0.1'),
      minQty: parseAmount('0.1'),
      maxQty: parseAmount('100'),
      minNotional: parseAmount('1'),
      makerBps: 10,
      takerBps: 20,
    });
  });

  async function fund(userId: string, assetId: string, amount: string) {
    await ledger.post(
      recipes.deposit({
        userId,
        assetId,
        amount: parseAmount(amount),
        rail: 'test',
        railRef: `${userId}:${assetId}:${amount}:${randomUUID()}`,
      }),
    );
  }

  it('refuses displayQty on a replay of a plain limit and writes no peak', async () => {
    await fund(ALICE, 'USDT', '2000');
    const app = Fastify();
    registerPrivateRest(app, {
      edgeSecret: SECRET,
      serviceName: 'svc-trade',
      icebergDisplay: sqlIcebergDisplay(sql),
      findClientOrder: (principal: Principal, input: { symbol?: string; marketId?: string; clientOrderId?: string }) =>
        trade.findClientOrder(principal, input),
      marketBySymbol: (symbol: string) => trade.marketBySymbol(symbol),
      marketById: (marketId: string) => trade.marketById(marketId),
      lifecycleForMarket: (market: Market) => READY_MARKET_LIFECYCLE.snapshot(market),
      placeOrder: (principal: Principal, input: PlaceOrderInput) => trade.placeOrder(principal, input),
    } as PrivateRestDeps);
    const headers = signedHeaders();
    const body = { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '10', price: '100', clientOrderId: 'plain-1' };
    const first = await app.inject({ method: 'POST', url: '/api/v1/orders', headers, payload: body });
    expect(first.statusCode).toBe(201);
    const orderId = first.json().id as string;
    const replay = await app.inject({ method: 'POST', url: '/api/v1/orders', headers, payload: { ...body, displayQty: '1' } });
    expect(replay.statusCode).toBe(400);
    expect(replay.json().intafacedCode).toBe(TRADE_ICEBERG_DISPLAY_INVALID);
    const rows = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM trade.order_iceberg_display WHERE order_id = ${orderId}::uuid
    `;
    expect(rows[0]?.n).toBe(0);
    await app.close();
  });

  function icebergDoor(replaced: unknown[] = []): ReturnType<typeof Fastify> {
    const app = Fastify();
    registerPrivateRest(app, {
      edgeSecret: SECRET,
      serviceName: 'svc-trade',
      icebergDisplay: sqlIcebergDisplay(sql),
      findClientOrder: (principal: Principal, input: { symbol?: string; marketId?: string; clientOrderId?: string }) =>
        trade.findClientOrder(principal, input),
      marketBySymbol: (symbol: string) => trade.marketBySymbol(symbol),
      marketById: (marketId: string) => trade.marketById(marketId),
      lifecycleForMarket: (market: Market) => READY_MARKET_LIFECYCLE.snapshot(market),
      placeOrder: (principal: Principal, input: PlaceOrderInput) => trade.placeOrder(principal, input),
      replaceOrder: async (...args: unknown[]) => {
        replaced.push(args);
        throw new Error('the replace saga must not be reached');
      },
    } as unknown as PrivateRestDeps);
    return app;
  }

  const iceberg = (clientOrderId: string, symbol = 'BTC/USDT') => ({
    symbol,
    type: 'limit',
    side: 'buy',
    amount: '3',
    price: '100',
    clientOrderId,
    displayQty: '1',
  });

  async function aliceOrders(): Promise<Array<{ id: string; client_order_id: string; status: string }>> {
    return sql<Array<{ id: string; client_order_id: string; status: string }>>`
      SELECT id, client_order_id, status::text AS status FROM trade.orders WHERE user_id = ${ALICE} ORDER BY created_at
    `;
  }
});

function signedHeaders(): Record<string, string> {
  const principal: Principal = {
    sub: ALICE,
    userId: ALICE,
    sid: '99999999-9999-4999-8999-999999999999',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}
