import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TradeService } from './trade-service.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, principalFor } from './testing.js';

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
  let bus: MemoryEventBus;
  let trade: TradeService;
  let marketId: string;
  const alice = principalFor(ALICE, ['trade:read', 'trade:write']);
  const service = (futuresEnabled: boolean) =>
    new TradeService(db.sql, {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      futuresEnabled,
      bus,
      optionsTestQuotes: new Map([[CALL, QUOTE]]),
      paperOptionsStartBalance: amt('100000'),
    });
  const buy = (price: string, key: string) =>
    trade.placeOrder(alice, { marketId, side: 'buy', type: 'limit', qty: amt('1'), price: amt(price), clientOrderId: key });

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
    await db.sql`TRUNCATE trade.paper_option_positions, trade.paper_option_orders, trade.paper_option_accounts, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    bus = new MemoryEventBus('svc-trade');
    trade = service(true);
    const [row] = await db.sql`
      INSERT INTO trade.markets (
        symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at, paper, contract_size,
        option_type, option_style, option_strike, option_expiry_at, settlement_fixing
      ) VALUES (
        ${CALL}, 'BTC', 'USDC', 'options', '0.5'::numeric, '0.1'::numeric, '0.1'::numeric, '0.05'::numeric, 0, 0,
        'active', 'TEST paper call on BTC at 65000', now(), true, '1'::numeric, 'call', 'european', '65000'::numeric,
        ${new Date('2099-01-01T00:00:00.000Z')}, 'TEST paper: no price source'
      ) RETURNING id::text AS id
    `;
    marketId = String(row?.id);
  });

  it('a paper buy at or above the ask fills at once, from the practice balance', async () => {
    const order = await buy('2000', 'paper-fill-1');
    expect(order.status).toBe('filled');
    expect(order.filledQty).toBe(amt('1'));
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '98110', held: '0' });
  });

  it('a paper buy below the ask rests, and cancelling it gives the practice money back', async () => {
    const order = await buy('1200', 'paper-rest-1');
    expect(order.status).toBe('open');
    expect(order.filledQty).toBe(0n);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '100000', held: '1200' });
    expect((await trade.cancelOrder(alice, order.id)).status).toBe('cancelled');
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '100000', held: '0' });
    await expect(trade.cancelOrder(alice, order.id)).rejects.toMatchObject({ code: 'trade.order_not_open' });
    expect(bus.published.map((e) => (e.payload as { status: string }).status)).toEqual(['open', 'cancelled']);
  });

  it('a retry with the same client id answers the same order, and a different one refuses', async () => {
    const first = await buy('1200', 'paper-same-1');
    expect((await buy('1200', 'paper-same-1')).id).toBe(first.id);
    await expect(buy('1300', 'paper-same-1')).rejects.toMatchObject({ code: 'trade.client_order_id_conflict' });
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ held: '1200' });
  });

  it('nothing is placed while trading is switched off, or on a market that is not a paper option', async () => {
    trade = service(false);
    await expect(buy('2000', 'paper-off-1')).rejects.toMatchObject({ code: 'trade.spot_disabled' });
    trade = service(true);
    const reader = { ...alice, scopes: ['trade:read'] };
    await expect(trade.placeOrder(reader, { marketId, side: 'buy', type: 'limit', qty: amt('1') })).rejects.toMatchObject({
      code: 'scope.denied',
    });
    await db.sql`UPDATE trade.markets SET paper = false, status = 'halted'`;
    await expect(buy('2000', 'paper-live-1')).rejects.toMatchObject({ code: 'trade.spot_disabled' });
    const [count] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.orders`;
    expect(count?.n).toBe('0');
  });

  // Catches: a retry that races its first try and gets a database error, or a second order, instead of the one order.
  it('the same order sent eight times at once is one order, and every call gets it back', async () => {
    for (let round = 0; round < 25; round += 1) {
      const settled = await Promise.allSettled(Array.from({ length: 8 }, () => buy('1200', `paper-race-${round}`)));
      expect(
        settled.flatMap((s) => (s.status === 'rejected' ? [String(s.reason)] : [])),
        `round ${round}`,
      ).toEqual([]);
      expect(new Set(settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value.id] : []))).size).toBe(1);
      const [row] = await db.sql<Array<{ n: string }>>`
        SELECT count(*)::text AS n FROM trade.orders WHERE client_order_id = ${`paper-race-${round}`}`;
      expect(row?.n).toBe('1');
    }
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ held: '30000' });
  });

  it('an order needs the session or the API key it came from', async () => {
    const unattributed = { ...alice, sid: '' };
    const order = { marketId, side: 'buy' as const, type: 'limit', qty: amt('1'), price: amt('1200'), clientOrderId: 'paper-anon-1' };
    await expect(trade.placeOrder(unattributed, order)).rejects.toMatchObject({ code: 'trade.auth_attribution_missing' });
  });

  it("nobody cancels another person's order, and a key that only reads cancels none", async () => {
    const order = await buy('1200', 'paper-own-1');
    const stranger = principalFor('22222222-2222-4222-8222-222222222222', ['trade:read', 'trade:write']);
    await expect(trade.cancelOrder(stranger, order.id)).rejects.toMatchObject({ code: 'trade.order_not_found' });
    await expect(trade.cancelOrder({ ...alice, scopes: ['trade:read'] }, order.id)).rejects.toMatchObject({ code: 'scope.denied' });
    expect((await trade.getOrder(alice, order.id)).status).toBe('open');
  });
});
