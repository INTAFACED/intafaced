import { PositionService } from '../controls/test-admission.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  userAvailable,
  futuresLossSink,
} from '@intafaced/ledger-client';
import type { MemoryLedgerBook, PostRequest } from '@intafaced/ledger-client';

import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import type { QuotedMarkSource } from './liquidation-tick.js';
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
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-trade position-close-concurrency is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MARKET_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NOW = new Date('2026-08-06T12:00:00.000Z');

function slowMarks(inner: QuotedMarkSource, delayMs: number): QuotedMarkSource {
  const wait = () => new Promise((resolve) => setTimeout(resolve, delayMs));
  return {
    async quote(input) {
      await wait();
      return inner.quote(input);
    },
    async markPrice(input) {
      await wait();
      return inner.markPrice(input);
    },
  };
}

const POT_LOSER = '99999999-9999-4999-8999-999999999999';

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

describe('svc-trade position-close-concurrency (H8a PG-hard)', () => {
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

  let ledger: MemoryLedger;
  let marks: ReturnType<typeof memoryMarkBook>;
  let posted: PostRequest[] = [];

  const profitPot = () => futuresLossSink('USDT');
  const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

  function feed(price: string, marketId: string = MARKET) {
    marks.set({ marketId, price, quality: 'mid', asOfMs: NOW.getTime() });
  }

  function build(delayMs: number) {
    const source = delayMs > 0 ? slowMarks(marks.source(), delayMs) : marks.source();
    const recording: MemoryLedgerBook = {
      post: (request: PostRequest) => {
        posted.push(request);
        return ledger.post(request);
      },
      balance: ledger.balance.bind(ledger),
      balances: ledger.balances.bind(ledger),
      getTx: ledger.getTx.bind(ledger),
      getTxByKey: ledger.getTxByKey.bind(ledger),
    };
    return new PositionService(sql, tradeLedgerOver(recording), {
      marks: source,
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus: null,
      now: () => NOW,
    });
  }

  async function fundProfitSource(amount: string) {
    const seed = `pot-seed-${randomUUID()}`;
    await fundClearingPot(ledger, { loserUserId: POT_LOSER, assetId: 'USDT', amount: amt(amount), seedId: seed });
  }

  const balance = async (ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await ledger.balance(ref)).amount);

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    marks = memoryMarkBook();
    posted = [];
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()
      )
    `;
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${randomUUID()}` }),
    );
    await fundProfitSource('50000');
  });

  async function openWinner(service: PositionService) {
    feed('50000');
    const pos = await service.open({
      clientOpenId: 't-open-position-close-concurrency.test-1',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    feed('55000');
    return pos;
  }

  async function expectPaidExactlyOnce(positionId: string) {
    expect(await balance(userAvailable(ALICE, 'USDT'))).toBe('105000');
    expect(await balance(profitPot())).toBe('45000');
    expect(await balance(positionCollateralAccount(ALICE, 'USDT', positionId))).toBe('0');

    const [row] = await sql<{ status: string }[]>`SELECT status FROM trade.positions WHERE id = ${positionId}`;
    expect(row!.status).toBe('closed');
  }

  function profitPayouts(positionId: string): number {
    const keys = new Set(
      posted.filter((p) => p.reason === 'futures.profit.realized' && p.meta?.positionId === positionId).map((p) => p.idempotencyKey),
    );
    return keys.size;
  }

  it('the honest baseline: one close pays 5000 once', async () => {
    const service = build(25);
    const pos = await openWinner(service);
    await service.close(ALICE, pos.id!);
    await expectPaidExactlyOnce(pos.id!);
    expect(profitPayouts(pos.id!)).toBe(1);
  });

  it('eight concurrent closes with a 25 ms mark read pay the profit ONCE', async () => {
    const service = build(25);
    const pos = await openWinner(service);

    const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => service.close(ALICE, pos.id!)));

    await expectPaidExactlyOnce(pos.id!);
    expect(profitPayouts(pos.id!)).toBe(1);

    const fulfilled = attempts.filter((a) => a.status === 'fulfilled');
    expect(fulfilled).toHaveLength(8);
    const closers = fulfilled.filter((a) => a.value.replayed !== true);
    const replayed = fulfilled.filter((a) => a.value.replayed === true);
    expect(closers).toHaveLength(1);
    expect(replayed).toHaveLength(7);
    expect(closers[0]!.value.status).toBe('closed');
  });

  it('two concurrent closes with an instant mark also pay once', async () => {
    const service = build(0);
    const pos = await openWinner(service);
    await Promise.allSettled([service.close(ALICE, pos.id!), service.close(ALICE, pos.id!)]);
    await expectPaidExactlyOnce(pos.id!);
    expect(profitPayouts(pos.id!)).toBe(1);
  });

  it('seven of eight concurrent closes are refused before they touch the ledger', async () => {
    const service = build(25);
    const pos = await openWinner(service);
    const before = posted.length;

    await Promise.allSettled(Array.from({ length: 8 }, () => service.close(ALICE, pos.id!)));

    const closePosts = posted.slice(before);
    expect(closePosts.filter((p) => p.reason === 'futures.profit.realized')).toHaveLength(1);
    expect(closePosts.filter((p) => p.reason === 'futures.margin.release')).toHaveLength(1);
    await expectPaidExactlyOnce(pos.id!);
  });

  it('a row replayed to open does not pay the profit a second time', async () => {
    const service = build(0);
    const pos = await openWinner(service);
    await service.close(ALICE, pos.id!);
    await expectPaidExactlyOnce(pos.id!);

    await sql`UPDATE trade.positions SET status = 'open', closed_at = NULL WHERE id = ${pos.id}`;
    await Promise.allSettled([service.close(ALICE, pos.id!)]);

    expect(await balance(userAvailable(ALICE, 'USDT'))).toBe('105000');
    expect(await balance(profitPot())).toBe('45000');
    expect(await balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).toBe('0');
    expect(profitPayouts(pos.id!)).toBe(1);
  });

  it('two different positions each get paid — the key is per position, not per service', async () => {
    const service = build(25);
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET_2}, 'ETH/USDT-PERP', 'ETH', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'ETH perpetual', now()
      )
    `;
    feed('50000');
    feed('50000', MARKET_2);
    const a = await service.open({
      clientOpenId: 't-open-position-close-concurrency.test-2',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    const b = await service.open({
      clientOpenId: 't-open-position-close-concurrency.test-3',
      userId: ALICE,
      symbol: 'ETH/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    feed('55000');
    feed('55000', MARKET_2);
    await Promise.all([service.close(ALICE, a.id!), service.close(ALICE, b.id!)]);

    expect(await balance(userAvailable(ALICE, 'USDT'))).toBe('110000');
    expect(await balance(profitPot())).toBe('40000');
    expect(profitPayouts(a.id!)).toBe(1);
    expect(profitPayouts(b.id!)).toBe(1);
  });

  it('eight concurrent closes on a dark feed freeze once and nothing moves', async () => {
    const service = build(25);
    const pos = await openWinner(service);
    const beforeUser = await balance(userAvailable(ALICE, 'USDT'));
    marks.clear(MARKET);

    const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => service.close(ALICE, pos.id!)));
    expect(attempts.every((a) => a.status === 'fulfilled')).toBe(true);
    for (const a of attempts) {
      if (a.status === 'fulfilled') {
        expect(a.value.status).toBe('closing');
        expect(a.value.closingReason).toBe('trade.mark_missing');
      }
    }

    expect(await balance(userAvailable(ALICE, 'USDT'))).toBe(beforeUser);
    expect(await balance(profitPot())).toBe('50000');
    expect(await balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).toBe('5000');
    const [row] = await sql<{ status: string; closing_reason: string | null }[]>`
      SELECT status, closing_reason FROM trade.positions WHERE id = ${pos.id}
    `;
    expect(row!.status).toBe('closing');
    expect(row!.closing_reason).toBe('trade.mark_missing');
  });
});
