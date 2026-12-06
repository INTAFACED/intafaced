import { PositionService, TradeService, layeredTradeService, layeredPositionService } from '../controls/test-admission.js';
/**
 * Reducing risk is never blocked by the owner pre-trade limits (#4725), shown on the running services, PG-hard:
 * the limits' admission check runs on a futures open and never on its close, and a spot order that only shrinks a
 * position (reduce-only) or a seeded market-maker order is never sized against TRADE_MAX_ORDER, while the same order
 * without either is refused. Liquidation, ADL, the settlement and reconcile ticks cannot reach the limits at all
 * (pretrade-limits.test.ts, the module fences).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { memoryMarkBook } from './mark-source.js';
import type { OpenPositionInput } from './position-service.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import * as limits from './pretrade-limits.js';
import { installPreTradeCredit, withPreTradeCreditPlace, withPreTradeCreditOpen } from './pretrade-credit.js';
import type { Market } from '../spot/types.js';
import type { PlaceOrderInput } from '../spot/trade-service.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from '../spot/testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The admission check keeps its real code; each call is recorded.
vi.mock('./pretrade-limits.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./pretrade-limits.js')>();
  return { ...real, checkOpenAdmission: vi.fn(real.checkOpenAdmission) };
});

const LayeredTradeService = layeredTradeService(withPreTradeCreditPlace);
const LayeredPositionService = layeredPositionService(withPreTradeCreditOpen);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const IMAGE = 'postgres:16-alpine';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  try {
    const container = await testPostgres(IMAGE)
      .withDatabase('intafaced_limits_exempt_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    throw new Error(
      `svc-trade pretrade-limits-exempt is PG-hard (no skip-green). TEST_DATABASE_URL unset and Testcontainers could not start ${IMAGE}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-09-03T00:00:00.000Z');
const BTC_PERP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
const KEYS = ['TRADE_MAX_ORDER', 'TRADE_MAX_POSITION', 'TRADE_MAX_LOSS'] as const;
const BIG = '1000000000';

function setLimits(dims: { order?: string; position?: string; loss?: string }): void {
  for (const key of KEYS) delete process.env[key];
  if (dims.order !== undefined) process.env.TRADE_MAX_ORDER = dims.order;
  if (dims.position !== undefined) process.env.TRADE_MAX_POSITION = dims.position;
  if (dims.loss !== undefined) process.env.TRADE_MAX_LOSS = dims.loss;
}

installPreTradeCredit();

describe('owner pre-trade limits never block reducing risk (#4725, PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let matching: StubMatching;
  let trade: TradeService;
  let positions: PositionService;
  let marks: ReturnType<typeof memoryMarkBook>;
  let spot: Market;
  const principal = principalFor(ALICE);
  const admission = vi.mocked(limits.checkOpenAdmission);

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    for (const key of KEYS) delete process.env[key];
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    setLimits({});
    admission.mockClear();
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    const bus = new MemoryEventBus('svc-trade');
    matching = new StubMatching();
    marks = memoryMarkBook();
    trade = new LayeredTradeService(sql, tradeLedgerOver(ledger), matching, new StubPerks(), bus, {
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      seedPlaceEnabled: true,
      marketSlippageCapBps: 150,
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
    });
    positions = new LayeredPositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
    matching.asks = [['100', '5']];
    matching.bids = [['99', '5']];
    spot = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.0001'),
      minQty: amt('0.0001'),
      maxQty: amt('1000'),
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    });
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (${BTC_PERP}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC/USDT-PERP', now())
    `;
    marks.set({ marketId: BTC_PERP, price: '50000', quality: 'mid', asOfMs: NOW.getTime() });
    await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('1000000'), rail: 'test', railRef: 'exempt-usdt' }));
    await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'BTC', amount: amt('10'), rail: 'test', railRef: 'exempt-btc' }));
  });

  it('the admission check runs once on a futures open and never on its close, even with every limit at 0', async () => {
    setLimits({ order: BIG, position: BIG, loss: BIG });
    const pos = await positions.open({
      clientOpenId: 'exempt-open',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    } as OpenPositionInput);
    expect(admission).toHaveBeenCalledTimes(1);
    setLimits({ order: '0', position: '0', loss: '0' });
    marks.set({ marketId: BTC_PERP, price: '46000', quality: 'mid', asOfMs: NOW.getTime() });
    const closed = await positions.close(ALICE, pos.id!);
    expect(closed.status).toBe('closed');
    expect(admission).toHaveBeenCalledTimes(1);
  });

  it('a reduce-only or a seeded spot order above TRADE_MAX_ORDER is not sized against it; the same plain order is refused', async () => {
    setLimits({ order: '100', position: BIG, loss: BIG });
    const sell = { marketId: spot.id, side: 'sell' as const, type: 'limit' as const, qty: amt('2'), price: amt('100') };
    const reduce = await trade.placeOrder(principal, { ...sell, reduceOnly: true, clientOrderId: 'ex-ro' } as PlaceOrderInput);
    expect(reduce.status).not.toBe('rejected');
    const seeded = await trade.placeOrder(principal, {
      ...sell,
      price: amt('101'),
      seeded: true,
      clientOrderId: 'ex-seed',
    } as PlaceOrderInput);
    expect(seeded.status).not.toBe('rejected');
    await expect(trade.placeOrder(principal, { ...sell, clientOrderId: 'ex-plain' } as PlaceOrderInput)).rejects.toMatchObject({
      code: limits.LIMIT_MAX_ORDER,
    });
  });
});
