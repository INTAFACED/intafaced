import { PositionService, layeredPositionService } from '../controls/test-admission.js';
/**
 * Futures desk doors: partial close, flatten, reduce-only, margin summary,
 * position mode, and clientOpenId lookup. H8a PG-hard.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryLedger,
  add,
  formatAmount,
  insuranceFund,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  userAvailable,
  type Amount,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { MemoryEventBus } from '@intafaced/events';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { withPositionModeOpen } from './position-mode.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredPositionService = layeredPositionService(withPositionModeOpen);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres(H8A_IMAGE)
    .withDatabase('intafaced_h8a_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-08-06T12:00:00.000Z');

/** A trader who is not asserted on anywhere: the loser whose realised loss fills the clearing pot. */
const POT_LOSER = '99999999-9999-4999-8999-999999999999';

/**
 * Fund the clearing pot (`futuresLossSink`, the account losers pay into and
 * winners are paid from) the way it fills in production: a loser's deposit,
 * margin lock and realised loss.
 */
async function fundClearingPot(
  ledger: Pick<MemoryLedgerBook, 'post'>,
  input: { loserUserId: string; assetId: string; amount: bigint; seedId: string },
): Promise<void> {
  const positionId = `loser-${input.seedId}`;
  const { loserUserId: userId, assetId, amount } = input;
  await ledger.post(recipes.deposit({ userId, assetId, amount, rail: 'test', railRef: `clearing-pot-${input.seedId}` }));
  await ledger.post(recipes.futuresMarginLock({ positionId, userId, assetId, amount }));
  await ledger.post(
    recipes.futuresRealizeLoss({
      positionId,
      userId,
      assetId,
      fromMargin: amount,
      fromInsurance: 0n,
      lossId: `clearing-pot-${input.seedId}`,
    }),
  );
}

describe('futures desk money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let positions: PositionService;
  let marks: ReturnType<typeof memoryMarkBook>;

  const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

  function feed(price: string, marketId: string = MARKET) {
    marks.set({ marketId, price, quality: 'mid', asOfMs: NOW.getTime() });
  }

  async function fundProfitSource(amount: string) {
    const seedId = `pot-seed-${randomUUID()}`;
    await fundClearingPot(ledger, { loserUserId: POT_LOSER, assetId: 'USDT', amount: amt(amount), seedId: seedId });
  }

  async function insertMarket(id: string, symbol: string) {
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${id}, ${symbol}, 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', ${symbol}, now()
      )
    `;
    feed('50000', id);
  }

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets,
        trade.position_close_intents, trade.position_close_batches,
        trade.futures_open_requests, trade.account_position_modes
      RESTART IDENTITY CASCADE
    `;
    ledger = new MemoryLedger();
    marks = memoryMarkBook();
    positions = new LayeredPositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus: new MemoryEventBus('svc-trade'),
      now: () => NOW,
    });
    await insertMarket(MARKET, 'BTC/USDT-PERP');
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${randomUUID()}` }),
    );
  });

  async function openAlice(clientOpenId: string, extra?: { symbol?: string; side?: 'long' | 'short'; size?: Amount }) {
    return positions.open({
      clientOpenId,
      userId: ALICE,
      symbol: extra?.symbol ?? 'BTC/USDT-PERP',
      side: extra?.side ?? 'long',
      size: extra?.size ?? amt('1'),
      leverage: amt('10'),
      positionMode: 'one_way',
    });
  }

  it('partial close at a loss exceeding slice margin draws position margin before insurance and updates margin_current (#12393)', async () => {
    const seed = amt('5000');
    await ledger.post(recipes.deposit({ userId: POT_LOSER, assetId: 'USDT', amount: seed, rail: 'test', railRef: 'ins-seed' }));
    await ledger.post(
      recipes.feeCharge({
        chargeId: 'ins-fee',
        userId: POT_LOSER,
        module: 'trade',
        mode: 'asset',
        assetId: 'USDT',
        amount: seed,
      }),
    );
    await ledger.post(recipes.futuresInsuranceTopup({ topupId: 'ins-topup', assetId: 'USDT', amount: seed }));
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('5000');

    feed('1000');
    const pos = await openAlice('desk-deep-loss', { size: amt('10') });
    expect(pos.initialMargin).toBe('1000');
    const availAfterOpen = await availableUsdt();

    feed('850');
    const partial = await positions.closeQuantity(ALICE, pos.id!, { quantity: amt('5'), clientCloseId: 'desk-deep-loss-1' });
    expect(partial.realizedPnl).toBe('-750');
    expect(partial.contracts).toBe('5');
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('5000');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('250');
    expect(await availableUsdt()).toBe(availAfterOpen);
    const [afterPartial] = await sql<{ margin_current: string }[]>`
      SELECT margin_current::text FROM trade.positions WHERE id = ${pos.id}
    `;
    expect(formatAmount(amt(afterPartial!.margin_current))).toBe('250');

    // Closing the remaining 5 flat later returns only the 250 remaining, never 500.
    feed('1000');
    await positions.closeQuantity(ALICE, pos.id!, { quantity: amt('5'), clientCloseId: 'desk-deep-loss-2' });
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('5000');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('0');
    expect(await availableUsdt()).toBe(formatAmount(add(amt(availAfterOpen), amt('250'))));
  });

  async function availableUsdt(): Promise<string> {
    return formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount);
  }

  async function freezeExit(positionId: string, acceptedMark: string | null): Promise<void> {
    await sql`
      UPDATE trade.positions
      SET status = 'closing', closing_reason = 'mark_missing', accepted_mark = ${acceptedMark}
      WHERE id = ${positionId}
    `;
  }
});
