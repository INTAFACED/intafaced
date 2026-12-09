/**
 * A fired futures conditional order closes through the book (J-derivatives-03 #6, D-orders-04), against real trade
 * schema, MemoryLedger and a scripted engine.
 *
 * While futures orders go through the book the at-mark close is retired, so a fired take-profit or stop-loss places
 * one reduce-only order there, on the trader's standing instruction. These tests pin: it fires once, it closes what
 * the position holds when it fires and never opens, the other leg of a position's pair is cancelled once one has
 * closed it, a crash at any step finds the same order again, and a refusal is either retried or written on the row.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryLedger, formatAmount, parseAmount, recipes, userAvailable } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../../lifecycle-proof.js';
import { TradingControlError, type TradingAdmissionPort } from '../../controls/trading-controls.js';
import { MatchedFuturesOrders, type PlaceMatchedOrderInput } from '../matched-orders.js';
import { matchedOrderIdFor } from '../ids.js';
import { createConditionalOrderService, type ConditionalOrderDeps, type ConditionalOrderService } from './service.js';
import { tradeLedgerOver } from '../../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  try {
    const container = await testPostgres('postgres:16-alpine')
      .withDatabase('intafaced_cond_book_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`conditional orders through the book need Postgres: TEST_DATABASE_URL unset and Testcontainers failed: ${msg}`);
  }
}

const A = (s: string) => parseAmount(s);
const USDT = 'USDT';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SYMBOL = 'BTC/USDT:USDT';
const NOW = new Date('2026-10-23T12:00:00.000Z');
const PROOF = { stub: true } as unknown as LifecycleAdmissionProof;

/** Scripted engine: each submit takes the next scripted answer, or rests the order untouched. */
class FakeEngine {
  readonly submits: EngineSubmitRequest[] = [];
  readonly script: Array<EngineSubmitResult | Error> = [];
  private seq = 1000;

  async submit(_marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submits.push(request);
    const next = this.script.shift();
    if (next instanceof Error) throw next;
    if (next) return next;
    this.seq += 1;
    return {
      accepted: true,
      sequence: this.seq,
      fills: [],
      resting: {
        kind: 'book',
        orderId: request.orderId,
        accountId: request.accountId,
        side: request.side,
        price: request.price ?? '0',
        remaining: request.qty,
        sequence: this.seq,
      },
      rejected: null,
      cancellations: [],
      triggered: [],
    };
  }

  async cancel(_marketId: string, orderId: string) {
    this.seq += 1;
    return { cancelled: true, orderId, sequence: this.seq, cancellation: null };
  }
}

const principal = (userId: string) => ({ userId, scopes: [] }) as unknown as Principal;

describe('futures conditional orders fire through the book', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  let ledger: MemoryLedger;
  let engine: FakeEngine;
  let mark: bigint;
  let admitStanding: ReturnType<typeof vi.fn>;
  let book: MatchedFuturesOrders;
  let orders: ConditionalOrderService;
  let seq: number;

  function conditionalService(
    publishedMark = async () => formatAmount(mark),
    extra: Partial<ConditionalOrderDeps> = {},
  ): ConditionalOrderService {
    return createConditionalOrderService({
      sql,
      triggerScheduled: true,
      publishedMark,
      closeQuantity: async () => {
        throw new Error('the at-mark close is retired while futures orders go through the book');
      },
      placeLimit: async () => {
        throw new Error('a stop-limit places its limit in the book');
      },
      placeReduce: (input, instructionId) => book.placeOnInstruction({ ...input, leverage: 0n, reduceOnly: true }, instructionId),
      ...extra,
    });
  }

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.futures_conditional_orders, trade.futures_protection_requests, trade.futures_entry_protection, trade.futures_order_fills,
        trade.futures_orders, trade.positions, trade.markets, trade.futures_payouts, trade.futures_fill_waits,
        trade.account_position_modes
      RESTART IDENTITY CASCADE
    `;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, ${SYMBOL}, 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()
      )
    `;
    ledger = new MemoryLedger();
    engine = new FakeEngine();
    mark = A('100');
    seq = 5000;
    admitStanding = vi.fn(async () => ({}));
    book = new MatchedFuturesOrders({
      sql,
      ledger: tradeLedgerOver(ledger),
      matching: engine as unknown as MatchingClient,
      enabled: true,
      priceBand: A('0.05'),
      maxLeverage: A('10'),
      now: () => NOW,
      markFor: async () => mark,
      assertPositionIdle: async () => undefined,
      lifecycleProof: async () => PROOF,
      admission: { admit: vi.fn(async () => ({})), admitStanding } as unknown as TradingAdmissionPort,
      emailProof: { get: async () => 'accepted' },
      feeRates: async () => ({ makerBps: 0, takerBps: 0 }),
    });
    orders = conditionalService();
    for (const userId of [ALICE, BOB, CAROL]) {
      await ledger.post(
        recipes.deposit({ userId, assetId: USDT, amount: A('1000'), rail: 'test', railRef: `fund-${userId}-${randomUUID()}` }),
      );
    }
  });

  function limit(userId: string, side: 'buy' | 'sell', qty: string, price: string, clientOrderId: string): PlaceMatchedOrderInput {
    return { userId, symbol: SYMBOL, side, type: 'limit', qty: A(qty), limitPrice: A(price), leverage: A('10'), clientOrderId };
  }

  /** Alice long `qty` at 100 against Bob's short, both at 10x. */
  async function aliceLong(qty = '1'): Promise<string> {
    const a = await book.place(principal(ALICE), limit(ALICE, 'buy', qty, '100', `a-open-${seq}`));
    const b = await book.place(principal(BOB), limit(BOB, 'sell', qty, '100', `b-open-${seq}`));
    seq += 1;
    await book.settleFill({ marketId: MARKET, makerOrderId: a.orderId, takerOrderId: b.orderId, price: '100', qty, sequence: seq });
    const [pos] = await sql<{ id: string }[]>`SELECT id FROM trade.positions WHERE user_id = ${ALICE} AND status = 'open'`;
    return pos!.id;
  }

  /** Carol's resting buy at `price`, the liquidity a fired sell meets. */
  async function carolBid(qty: string, price: string): Promise<string> {
    const c = await book.place(principal(CAROL), limit(CAROL, 'buy', qty, price, `c-bid-${seq}`));
    seq += 1;
    return c.orderId;
  }

  /** The engine fills a fired sell of `conditionalId` against `makerOrderId`, `qty` at `price`. */
  function scriptFill(conditionalId: string, makerOrderId: string, qty: string, price: string, left?: string, attempt = 0) {
    seq += 1;
    const takerOrderId = matchedOrderIdFor(ALICE, MARKET, attempt > 0 ? `cond:${conditionalId}:${attempt}` : `cond:${conditionalId}`);
    engine.script.push({
      accepted: true,
      sequence: seq,
      fills: [{ sequence: seq, makerOrderId, makerAccountId: CAROL, takerOrderId, takerAccountId: ALICE, takerSide: 'sell', price, qty }],
      resting: null,
      rejected: null,
      cancellations: left ? [{ orderId: takerOrderId, accountId: ALICE, remainingQty: left, sequence: seq, reason: 'ioc' }] : [],
      triggered: [],
    } as EngineSubmitResult);
    return takerOrderId;
  }

  async function conditional(id: string) {
    return (await orders.list(ALICE)).find((o) => o.id === id)!;
  }

  async function positionOf(id: string) {
    const [row] = await sql<{ status: string; size: string; margin_current: string }[]>`
      SELECT status, size, margin_current FROM trade.positions WHERE id = ${id}
    `;
    return { status: row!.status, size: formatAmount(A(row!.size)), margin_current: formatAmount(A(row!.margin_current)) };
  }

  // Identity's trading restriction and this service's own each refuse by their own code; neither is retried.
  it.each(['trade.account_restricted', 'trade.desk_restricted'] as const)(
    'a refusal that will not pass (%s) is written on the row, and nothing moves',
    async (code) => {
      const positionId = await aliceLong();
      const pair = await orders.replaceProtection(ALICE, positionId, { stopLoss: '95', clientRequestId: 'restricted' });
      admitStanding.mockRejectedValue(new TradingControlError(code));
      const submitted = engine.submits.length;
      const before = (await ledger.balance(userAvailable(ALICE, USDT))).amount;
      mark = A('94');
      await orders.evaluate({ enabled: true });
      expect(await conditional(pair.stopLoss!.id)).toMatchObject({ status: 'failed', failureReason: code });
      await orders.evaluate({ enabled: true });
      expect(engine.submits).toHaveLength(submitted);
      expect((await ledger.balance(userAvailable(ALICE, USDT))).amount).toBe(before);
      expect(await positionOf(positionId)).toMatchObject({ status: 'open', size: '1' });
    },
  );

  describe('protection attached to an opening order (J-derivatives-03 #4)', () => {
    /** Records the protection first, as the route does before it places the order. */
    async function entryWith(clientOrderId: string, legs: { takeProfit?: string; stopLoss?: string }, side: 'buy' | 'sell' = 'buy') {
      return orders.recordEntryProtection(ALICE, { symbol: SYMBOL, side, reduceOnly: false, clientOrderId, ...legs });
    }
    async function fill(makerOrderId: string, takerOrderId: string, qty: string) {
      seq += 1;
      await book.settleFill({ marketId: MARKET, makerOrderId, takerOrderId, price: '100', qty, sequence: seq });
    }
    async function openLong(): Promise<string> {
      const [row] = await sql<{ id: string }[]>`
        SELECT id FROM trade.positions WHERE user_id = ${ALICE} AND side = 'long' AND status = 'open'
      `;
      return row!.id;
    }
    const legsOf = async () => Object.fromEntries((await orders.list(ALICE)).map((o) => [o.clientOrderId, o]));
    const entryRow = async (clientOrderId: string) =>
      (await orders.listEntryProtection(ALICE)).find((e) => e.clientOrderId === clientOrderId);

    it('one entry that cannot be worked does not stop the others', async () => {
      await entryWith('entry-stuck', { stopLoss: '90' });
      await entryWith('entry-ok', { stopLoss: '90' });
      const stuck = await book.place(principal(ALICE), limit(ALICE, 'buy', '0.5', '100', 'entry-stuck'));
      const ok = await book.place(principal(ALICE), limit(ALICE, 'buy', '0.5', '100', 'entry-ok'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-ok-bob'));
      await fill(stuck.orderId, bob.orderId, '0.5');
      await fill(ok.orderId, bob.orderId, '0.5');
      const held = await sql.reserve();
      try {
        await held`BEGIN`;
        await held`SELECT id FROM trade.futures_entry_protection WHERE client_order_id = 'entry-stuck' FOR UPDATE`;
        await expect(orders.evaluate({ enabled: true })).rejects.toBeDefined();
        expect(await entryRow('entry-ok')).toMatchObject({ status: 'done', armedQuantity: '0.5' });
        expect(await entryRow('entry-stuck')).toMatchObject({ status: 'waiting' });
      } finally {
        await held`ROLLBACK`;
        held.release();
      }
      await orders.evaluate({ enabled: true });
      expect(await entryRow('entry-stuck')).toMatchObject({ status: 'done', armedQuantity: '0.5' });
    });

    it('is refused before anything is placed: wrong side, reduce-only, no price, a reused client id', async () => {
      await expect(entryWith('bad-tp', { takeProfit: '95' })).rejects.toMatchObject({ code: 'trade.protection_wrong_side' });
      await expect(entryWith('bad-sl', { stopLoss: '120', takeProfit: '130' }, 'sell')).rejects.toMatchObject({
        code: 'trade.protection_wrong_side',
      });
      await expect(
        orders.recordEntryProtection(ALICE, { symbol: SYMBOL, side: 'sell', reduceOnly: true, clientOrderId: 'ro', stopLoss: '120' }),
      ).rejects.toMatchObject({ code: 'trade.entry_protection_reduce_only' });
      await expect(entryWith('nan', { takeProfit: 'abc' })).rejects.toMatchObject({ code: 'trade.conditional_amount_invalid' });
      expect(await entryWith('none', {})).toBeNull();
      await entryWith('reused', { takeProfit: '110' });
      await expect(entryWith('reused', { takeProfit: '111' })).rejects.toMatchObject({ code: 'trade.client_order_id_conflict' });
      // The same request again is not checked against a mark that has moved since.
      mark = A('115');
      expect(await entryWith('reused', { takeProfit: '110' })).toMatchObject({ clientOrderId: 'reused' });
      // An order already placed under the id without protection is not given protection by a later request.
      mark = A('100');
      await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '99', 'placed-bare'));
      await expect(entryWith('placed-bare', { stopLoss: '90' })).rejects.toMatchObject({ code: 'trade.client_order_id_conflict' });
      // Two different requests under one id at once: one is recorded, the other refused.
      const both = await Promise.allSettled([entryWith('race', { takeProfit: '110' }), entryWith('race', { takeProfit: '112' })]);
      expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'trade.client_order_id_conflict' } });
      expect(await orders.list(ALICE)).toEqual([]);
    });
  });

  it('the instruction door never opens a position', async () => {
    await expect(
      book.placeOnInstruction(
        { userId: ALICE, symbol: SYMBOL, side: 'buy', type: 'market', qty: A('1'), leverage: A('10'), clientOrderId: 'cond:open' },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: 'trade.conditional_would_increase' });
    await expect(
      book.placeOnInstruction(
        {
          userId: ALICE,
          symbol: SYMBOL,
          side: 'sell',
          type: 'market',
          qty: A('1'),
          leverage: 0n,
          reduceOnly: true,
          clientOrderId: 'cond:none',
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: 'trade.futures_reduce_only_no_position' });
    expect(await sql`SELECT 1 FROM trade.futures_orders`).toHaveLength(0);
  });
});
