/**
 * The futures book's figures for a position closed at the mark.
 *
 * A closed position partly closed at the mark first reports what it realised and closed in all, not its last remainder:
 * long 1 @50000, close 0.4 @51000 (+400), then the rest @52000 (+1200) is 1600 on 1 contract, as the ledger paid.
 *
 * The margin summary's buying power is the open admission's own: deposit 1000 and open with 100 of initial margin, and
 * admission still allows 900 more (haircut 0), so the summary says 900, not the free 900 less the 100 a second time.
 */
import { randomUUID } from 'node:crypto';
import { layeredPositionService, type PositionService } from '../controls/test-admission.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { MemoryEventBus } from '@intafaced/events';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { DEFAULT_FUTURES_LADDER_POLICY } from './ladder-policy.test-harness.js';
import { withPositionModeOpen } from './position-mode.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredPositionService = layeredPositionService(withPositionModeOpen);
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const c = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_at_mark_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: c.getConnectionUri(), stop: async () => void (await c.stop()) };
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-08-06T12:00:00.000Z');
const POT_LOSER = '99999999-9999-4999-8999-999999999999';

async function fundClearingPot(ledger: Pick<MemoryLedgerBook, 'post'>, amount: bigint, seedId: string) {
  const positionId = `loser-${seedId}`;
  const userId = POT_LOSER;
  const assetId = 'USDT';
  await ledger.post(recipes.deposit({ userId, assetId, amount, rail: 'test', railRef: `clearing-pot-${seedId}` }));
  await ledger.post(recipes.futuresMarginLock({ positionId, userId, assetId, amount }));
  await ledger.post(
    recipes.futuresRealizeLoss({ positionId, userId, assetId, fromMargin: amount, fromInsurance: 0n, lossId: `clearing-pot-${seedId}` }),
  );
}

describe('futures figures at the mark', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let positions: PositionService;
  let marks: ReturnType<typeof memoryMarkBook>;
  const feed = (price: string) => marks.set({ marketId: MARKET, price, quality: 'mid', asOfMs: NOW.getTime() });

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets, trade.position_close_intents,
      trade.position_close_batches, trade.futures_open_requests, trade.account_position_modes RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    marks = memoryMarkBook();
    positions = new LayeredPositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(formatAccountRef(recipeProfitFundingAccount('USDT'))),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus: new MemoryEventBus('svc-trade'),
      now: () => NOW,
      ladder: { policy: DEFAULT_FUTURES_LADDER_POLICY, depth: { depthNotional: async () => amt('1000000') } },
    });
    await sql`INSERT INTO trade.markets (id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at)
      VALUES (${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC/USDT-PERP', now())`;
    feed('50000');
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${randomUUID()}` }),
    );
  });

  it('reports the whole realised pnl (1600), not the last remainder (1200)', async () => {
    await fundClearingPot(ledger, amt('10000'), `seed-${randomUUID()}`);
    const pos = await positions.open({
      clientOpenId: 'partial-at-mark',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
      positionMode: 'one_way',
    });
    feed('51000');
    const first = await positions.closeQuantity(ALICE, pos.id!, { quantity: amt('0.4'), clientCloseId: 'partial-at-mark-a' });
    expect(first.realizedPnl).toBe('400');
    feed('52000');
    const last = await positions.close(ALICE, pos.id!);

    const posted = ledger
      .journal()
      .filter((tx) => tx.reason === 'futures.profit.realized' && tx.idempotencyKey.includes(pos.id!))
      .map((tx) => tx.entries.find((e) => e.direction === 'debit')!.amount as bigint)
      .reduce((a, b) => a + b, 0n);
    expect(formatAmount(posted as never)).toBe('1600'); // the ledger paid 400 + 1200

    const [listed] = await positions.listClosed(ALICE, { limit: 10 });
    expect({ realizedPnl: listed!.realizedPnl, contracts: listed!.contracts }).toEqual({ realizedPnl: '1600', contracts: '1' });
    expect(last.realizedPnl).toBe('1200'); // this close's own result
    const got = await positions.get(ALICE, pos.id!);
    expect({ realizedPnl: got.realizedPnl, contracts: got.contracts }).toEqual({ realizedPnl: '1600', contracts: '1' });
  });

  it.each([
    [0, '900'],
    [1000, '800'],
  ])('the margin summary at haircut %i bps says the buying power admission allows (%s)', async (haircut, want) => {
    const BOB = '22222222-2222-4222-8222-222222222222';
    const before = process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
    process.env.TRADE_COLLATERAL_HAIRCUT_BPS = String(haircut);
    try {
      await ledger.post(
        recipes.deposit({ userId: BOB, assetId: 'USDT', amount: amt('1000'), rail: 'test', railRef: `fund-bob-${haircut}` }),
      );
      await positions.open({
        clientOpenId: `buying-power-${haircut}`,
        userId: BOB,
        symbol: 'BTC/USDT-PERP',
        side: 'long',
        size: amt('0.02'),
        leverage: amt('10'),
        positionMode: 'one_way',
      });
      const figures = await positions.collateralFigures(BOB, 'USDT');
      const summary = await positions.marginSummary(BOB, 'USDT');
      expect(summary.totalInitialMargin).toBe('100');
      expect(summary.buyingPower).toBe(want);
      expect(summary.buyingPower).toBe(formatAmount(figures.buyingPower!));
    } finally {
      if (before === undefined) delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
      else process.env.TRADE_COLLATERAL_HAIRCUT_BPS = before;
    }
  });
});
