import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TradeService } from '../controls/test-admission.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from './testing.js';
import type { Market } from './types.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_order_place_race_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const ROUNDS = 100;
const AT_ONCE = 8;

describe('order place race (PG-hard)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  async function setup(paper: boolean) {
    await db.sql`TRUNCATE trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    const ledger = new MemoryLedger();
    const trade = new TradeService(db.sql, tradeLedgerOver(ledger), new StubMatching(), new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
    });
    const listed: Market = await trade.listMarket({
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
    if (paper) await db.sql`UPDATE trade.markets SET paper = true WHERE id = ${listed.id}`;
    await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: 'race:u' }));
    return { trade, ledger, market: listed };
  }

  const alice = principalFor(ALICE, ['trade:read', 'trade:write']);

  for (const paper of [false, true]) {
    it(`${paper ? 'a paper' : 'a live'} order sent ${AT_ONCE} times at once: every call returns the one stored order, never 23505`, async () => {
      const { trade, ledger, market } = await setup(paper);
      for (let round = 0; round < ROUNDS; round += 1) {
        const input = {
          marketId: market.id,
          side: 'buy' as const,
          type: 'limit',
          qty: amt('1'),
          price: amt('50'),
          clientOrderId: `race-${paper ? 'p' : 'l'}-${round}`,
        };
        const settled = await Promise.allSettled(Array.from({ length: AT_ONCE }, () => trade.placeOrder(alice, input)));
        const failures = settled.flatMap((s) => (s.status === 'rejected' ? [String((s.reason as Error)?.message ?? s.reason)] : []));
        expect(failures, `round ${round}`).toEqual([]);
        const ids = new Set(settled.map((s) => (s as PromiseFulfilledResult<{ id: string }>).value.id));
        expect(ids.size).toBe(1);
        const rows = await db.sql<Array<{ n: number }>>`
          SELECT count(*)::int AS n FROM trade.orders WHERE user_id = ${ALICE} AND client_order_id = ${input.clientOrderId}
        `;
        expect(rows[0]?.n).toBe(1);
        const [id] = [...ids];
        expect(ledger.journal().filter((tx) => tx.idempotencyKey === `order.hold:${id}`)).toHaveLength(paper ? 0 : 1);
      }
    }, 120_000);
  }

  // Catches: two orders at once both taking the last place under an open-order limit; a race across two
  // database connections, which no type, schema or single-order test reaches.
  it('two orders at once, one below the limit: one rests, the other is refused and holds nothing', async () => {
    const place = async (limit: 'person' | 'market') => {
      const { trade, ledger, market } = await setup(false);
      const second = await trade.listMarket({ ...market, symbol: 'ETH/USDT', baseAsset: 'ETH' });
      if (limit === 'person') vi.stubEnv('TRADE_MAX_OPEN_ORDERS', '2');
      else
        await db.sql`INSERT INTO trade.operator_risk_limits (id, market_id, version, throttle, operator_id, approver_id, reason, approval_id)
          VALUES (${randomUUID()}, ${market.id}, 1, '2', ${ALICE}, ${BOB}, 'open-order cap under test', ${randomUUID()})`;
      const order = (clientOrderId: string, marketId = market.id) =>
        trade.placeOrder(alice, { marketId, side: 'buy', type: 'limit', qty: amt('1'), price: amt('50'), clientOrderId });
      const code = limit === 'person' ? 'trade.limit_max_open_orders' : 'trade.operator_throttle';
      for (let round = 0; round < 25; round += 1) {
        const first = await order(`${limit}-${round}-first`);
        const settled = await Promise.allSettled([
          order(`${limit}-${round}-a`),
          order(`${limit}-${round}-b`, limit === 'person' ? second.id : market.id),
        ]);
        const placed = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
        const refused = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason as { code?: string }] : []));
        expect(placed, `${limit} round ${round}`).toHaveLength(1);
        expect(refused[0]?.code).toBe(code);
        const rows = await db.sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE user_id = ${ALICE} AND status = 'open'`;
        expect(rows.map((r) => r.id).sort()).toEqual([first.id, placed[0]!.id].sort());
        expect(ledger.journal().filter((tx) => tx.idempotencyKey.startsWith('order.hold:'))).toHaveLength(2 * (round + 1));
        for (const { id } of [first, placed[0]!]) await trade.cancelOrder(alice, id);
      }
    };
    try {
      await place('person');
      vi.unstubAllEnvs();
      await place('market');
    } finally {
      vi.unstubAllEnvs();
    }
  }, 120_000);
});
