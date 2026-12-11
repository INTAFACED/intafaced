/**
 * A paper option order fills against its contract's own quote (PG-hard, never skipped).
 *
 * A trader on the desk's Options layout could place and cancel a paper option order, but it never filled: a paper
 * order was recorded with no hold and any fill was refused, so nobody could ever hold a paper option. A buy priced at or
 * above the contract's ask now fills at the ask at once; one below it rests. Nothing is posted to the ledger either way.
 * The figures are TEST fixtures, never product law. The paper options book's full behaviour is in
 * paper-options.money.test.ts; this file reaches it only through `placeOrder`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TradeService } from '../controls/test-admission.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from './testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const CALL = 'TESTBTC65000C/USDC';
const QUOTE = {
  bid: '1830',
  ask: '1890',
  iv: '0.54',
  openInterest: '845',
  volume: '312',
  chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
};

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_paper_option_fill_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('a paper option order on the desk (PG-hard)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let ledger: MemoryLedger;
  let trade: TradeService;
  let marketId: string;
  const alice = principalFor(ALICE, ['trade:read', 'trade:write']);
  const buy = (price: string, key: string) =>
    trade.placeOrder(alice, { marketId, side: 'buy', type: 'limit', qty: amt('1'), price: amt(price), clientOrderId: key } as never);

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    // The start-up options as index.ts passes them: the contract's TEST quote and a TEST paper starting amount.
    const options = {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      optionsTestQuotes: new Map([[CALL, QUOTE]]),
      paperOptionsStartBalance: amt('100000'),
    };
    trade = new TradeService(
      db.sql,
      tradeLedgerOver(ledger),
      new StubMatching(),
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
      options as never,
    );
    const [row] = await db.sql`
      INSERT INTO trade.markets (
        symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at, paper, contract_size,
        option_type, option_style, option_strike, option_expiry_at, settlement_fixing
      ) VALUES (
        ${CALL}, 'BTC', 'USDC', 'options', '0.5'::numeric, '0.1'::numeric, '0.1'::numeric, '0.05'::numeric, 0, 0,
        'active', 'TEST paper call on BTC at 65000', now(), true, '1'::numeric, 'call', 'european', '65000'::numeric,
        ${new Date(Date.now() + 30 * 86_400_000)}, 'TEST paper: no price source'
      ) RETURNING id::text AS id
    `;
    marketId = String(row?.id);
  });

  it('a paper buy at or above the ask fills at once, and nothing is posted', async () => {
    const order = await buy('2000', 'paper-fill-1');
    expect(order.status).toBe('filled');
    expect(order.filledQty).toBe(amt('1'));
    expect(ledger.journal()).toEqual([]);
  });

  it('a paper buy below the ask rests, and nothing is posted', async () => {
    const order = await buy('1200', 'paper-rest-1');
    expect(order.status).toBe('open');
    expect(order.filledQty).toBe(0n);
    expect(ledger.journal()).toEqual([]);
  });
});
