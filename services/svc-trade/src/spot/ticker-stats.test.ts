import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TradeService } from '../controls/test-admission.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, PUBLISHED_TEST_FEE_SCHEDULE } from './testing.js';
import { createTickerStatsReader } from './ticker-stats.js';
import type { Market } from './types.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-trade ticker-stats is PG-hard (no skip-green). TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const BOB = '22222222-2222-4222-8222-222222222222';
const SESSION = '99999999-9999-4999-8999-999999999999';
const NOW = Date.parse('2026-10-13T12:30:00.000Z');


describe('svc-trade ticker-stats (H8a PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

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

  let trade: TradeService;
  let btc: Market;
  let eth: Market;
  let sol: Market;
  let seq = 0;

  async function list(symbol: string, base: string): Promise<Market> {
    return trade.listMarket({
      symbol,
      baseAsset: base,
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.0001'),
      minQty: amt('0.0001'),
      maxQty: amt('1000'),
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    });
  }

  beforeEach(async () => {
    await sql`TRUNCATE trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    seq = 0;
    trade = new TradeService(
      sql,
      tradeLedgerOver(new MemoryLedger()),
      new StubMatching(),
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
      {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 200,
      },
    );
    btc = await list('BTC/USDT', 'BTC');
    eth = await list('ETH/USDT', 'ETH');
    sol = await list('SOL/USDT', 'SOL');
  });

  async function order(marketId: string, seeded: boolean): Promise<string> {
    const id = randomUUID();
    await sql`
      INSERT INTO trade.orders (
        id, user_id, market_id, side, type, price, qty, status, tif, hold_asset, hold_amount, fee_discount_bps, session_id, seeded
      ) VALUES (
        ${id}, ${BOB}, ${marketId}, 'sell', 'limit', ${'1'}::numeric, ${'1'}::numeric,
        'filled', 'GTC', 'BTC', ${'0'}::numeric, 0, ${SESSION}, ${seeded}
      )`;
    return id;
  }

  async function trade_(
    market: Market,
    price: string,
    qty: string,
    ts: number,
    opts: { seeded?: boolean; liquidity?: 'taker' | 'maker' } = {},
  ): Promise<void> {
    const a = await order(market.id, opts.seeded === true);
    const b = await order(market.id, false);
    seq += 1;
    const quote = (amt(price) * amt(qty)) / 10n ** 18n;
    await sql`
      INSERT INTO trade.fills (
        id, order_id, counter_order_id, market_id, user_id, side, liquidity,
        price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence, ts
      ) VALUES (
        ${randomUUID()}, ${a}, ${b}, ${market.id}, ${BOB}, 'sell', ${opts.liquidity ?? 'taker'},
        ${price}::numeric, ${qty}::numeric, ${formatAmount(quote)}::numeric, 'USDT', ${'0'}::numeric, 0, ${seq}, ${new Date(ts)}
      )`;
  }

  const ago = (ms: number) => NOW - ms;








  it('a market that printed after its stats were cached is read again inside the TTL (J-cex-spot-14 #8)', async () => {
    const read = createTickerStatsReader(sql, { ttlMs: 3000 });
    const before = (await read([eth.id], NOW, new Map())).get(eth.id)!;
    expect(before.baseVolume).toBeNull();

    const printedAt = NOW + 1000;
    await trade_(eth, '7', '2', printedAt);
    const after = (await read([eth.id], NOW + 1500, new Map([[eth.id, printedAt]]))).get(eth.id)!;
    expect(formatAmount(after.baseVolume!), 'the volume includes the print the row shows as its last').toBe('2');

    await trade_(eth, '8', '5', NOW + 1200);
    const warm = (await read([eth.id], NOW + 2000, new Map([[eth.id, printedAt]]))).get(eth.id)!;
    expect(warm).toBe(after);
  });
});
