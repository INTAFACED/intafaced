import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase } from '@intafaced/db';
import { describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { PositionService } from '../controls/test-admission.js';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');

const ALICE = '11111111-1111-4111-8111-111111111111';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SYMBOL = 'BTC/USDT-PERP';
const NOW = new Date('2026-08-08T12:00:00.000Z');
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

describe('migration 0075 over existing duplicates (Postgres)', () => {
  it('refuses with a clear error and deletes nothing', async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    let stopC: () => Promise<void> = async () => undefined;
    if (!url) {
      const c = await testPostgres('postgres:16-alpine').start();
      url = c.getConnectionUri();
      stopC = async () => {
        await c.stop();
      };
    }
    const names = readdirSync(drizzle)
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort();
    const idx = names.findIndex((f) => f.startsWith('0075_'));
    const before = names.slice(0, idx).map((f) => readFileSync(join(drizzle, f), 'utf8'));
    const db2 = await createTestDatabase({ service: 'trade', url, migrations: before });
    try {
      const s = db2.sql;
      await s`INSERT INTO trade.markets (id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at)
        VALUES (${MARKET}, ${SYMBOL}, 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now())`;
      const [p] = await s<{ id: string }[]>`
        INSERT INTO trade.positions (user_id, market_id, side, status, margin_mode, size, entry_price, leverage,
          margin_initial, margin_current, margin_asset, funding_paid)
        VALUES (${ALICE}, ${MARKET}, 'long', 'open', 'isolated', '1', '50000', '10', '5000', '5000', 'USDT', '0') RETURNING id`;
      for (const id of ['a1', 'a2'])
        await s`INSERT INTO trade.position_margin_adjustments (position_id, client_adjustment_id, request_fingerprint, sequence, status, result, completed_at)
          VALUES (${p!.id}, ${id}, ${id}, 2, 'completed', '{}'::jsonb, now())`;
      await expect(s.unsafe(readFileSync(join(drizzle, names[idx]!), 'utf8'))).rejects.toThrow(/sharing one \(position_id, sequence\)/);
      expect(await s`SELECT 1 FROM trade.position_margin_adjustments`).toHaveLength(2);
    } finally {
      await db2.drop();
      await stopC();
    }
  }, 120_000);
});

describe('migration 0075 over a lagging counter (Postgres)', () => {
  it('moves the counter up, so the next real adjustment succeeds', async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    let stopC: () => Promise<void> = async () => undefined;
    if (!url) {
      const c = await testPostgres('postgres:16-alpine').start();
      url = c.getConnectionUri();
      stopC = async () => {
        await c.stop();
      };
    }
    const names = readdirSync(drizzle)
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort();
    const idx = names.findIndex((f) => f.startsWith('0075_'));
    const before = names.slice(0, idx).map((f) => readFileSync(join(drizzle, f), 'utf8'));
    const db3 = await createTestDatabase({ service: 'trade', url, migrations: before });
    try {
      const s = db3.sql;
      await s`INSERT INTO trade.markets (id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at)
        VALUES (${MARKET}, ${SYMBOL}, 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now())`;
      const [p] = await s<{ id: string }[]>`
        INSERT INTO trade.positions (user_id, market_id, side, status, margin_mode, size, entry_price, leverage,
          margin_initial, margin_current, margin_asset, funding_paid)
        VALUES (${ALICE}, ${MARKET}, 'long', 'open', 'isolated', '1', '50000', '10', '5000', '5000', 'USDT', '0') RETURNING id`;
      await s`INSERT INTO trade.position_margin_adjustments (position_id, client_adjustment_id, request_fingerprint, sequence, status, result, completed_at)
        VALUES (${p!.id}, 'noop', 'leverage:10', 2, 'completed', '{}'::jsonb, now())`;
      const [q] = await s<{ id: string }[]>`
        INSERT INTO trade.positions (user_id, market_id, side, status, margin_mode, size, entry_price, leverage,
          margin_initial, margin_current, margin_asset, funding_paid, margin_adjust_request)
        VALUES (${ALICE}, ${MARKET}, 'short', 'open', 'isolated', '1', '50000', '10', '5000', '5000', 'USDT', '0', 'pend') RETURNING id`;
      await s`INSERT INTO trade.position_margin_adjustments (position_id, client_adjustment_id, request_fingerprint, sequence, created_at)
        VALUES (${q!.id}, 'pend', 'leverage:5', 2, ${new Date(NOW.getTime() - 8 * 60 * 1000)})`;
      await s.unsafe(readFileSync(join(drizzle, names[idx]!), 'utf8'));
      const [pos] = await s<{ margin_adjust_seq: number }[]>`SELECT margin_adjust_seq FROM trade.positions WHERE id = ${p!.id}`;
      expect(pos!.margin_adjust_seq).toBe(2);

      const [pend] = await s<{ margin_adjust_seq: number }[]>`SELECT margin_adjust_seq FROM trade.positions WHERE id = ${q!.id}`;
      expect(pend!.margin_adjust_seq).toBe(1);

      for (const later of names.slice(idx + 1)) await s.unsafe(readFileSync(join(drizzle, later), 'utf8'));

      const ledger = new MemoryLedger();
      await ledger.post(
        recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${randomUUID()}` }),
      );
      const svc = new PositionService(s, tradeLedgerOver(ledger), {
        marks: memoryMarkBook().source(),
        profitSource: profitSourceFromConfig(PROFIT_SOURCE),
        maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
        bus: null,
        now: () => NOW,
      });
      const real = await svc.setLeverage({ userId: ALICE, symbol: SYMBOL, positionId: p!.id, leverage: amt('5') });
      expect(real.leverage).toBe('5');
      const seqs = await s<{ sequence: number }[]>`
        SELECT sequence FROM trade.position_margin_adjustments WHERE position_id = ${p!.id} ORDER BY sequence`;
      expect(seqs.map((r) => r.sequence)).toEqual([2, 3]);

      const retried = await svc.setLeverage({
        userId: ALICE,
        symbol: SYMBOL,
        positionId: q!.id,
        leverage: amt('5'),
        clientAdjustmentId: 'pend',
      });
      expect(retried.leverage).toBe('5');
      const [after] = await s<{ margin_adjust_seq: number }[]>`SELECT margin_adjust_seq FROM trade.positions WHERE id = ${q!.id}`;
      expect(after!.margin_adjust_seq).toBe(2);
      const pendSeqs = await s<{ sequence: number }[]>`
        SELECT sequence FROM trade.position_margin_adjustments WHERE position_id = ${q!.id}`;
      expect(pendSeqs.map((r) => r.sequence)).toEqual([2]);
    } finally {
      await db3.drop();
      await stopC();
    }
  }, 120_000);
});
