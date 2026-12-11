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

  async function aliceLong(qty = '1'): Promise<string> {
    const a = await book.place(principal(ALICE), limit(ALICE, 'buy', qty, '100', `a-open-${seq}`));
    const b = await book.place(principal(BOB), limit(BOB, 'sell', qty, '100', `b-open-${seq}`));
    seq += 1;
    await book.settleFill({ marketId: MARKET, makerOrderId: a.orderId, takerOrderId: b.orderId, price: '100', qty, sequence: seq });
    const [pos] = await sql<{ id: string }[]>`SELECT id FROM trade.positions WHERE user_id = ${ALICE} AND status = 'open'`;
    return pos!.id;
  }

  async function carolBid(qty: string, price: string): Promise<string> {
    const c = await book.place(principal(CAROL), limit(CAROL, 'buy', qty, price, `c-bid-${seq}`));
    seq += 1;
    return c.orderId;
  }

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


  describe('the price a stop is judged on (J-derivatives-03 #5)', () => {
    async function tradeAt(price: string) {
      const sell = await book.place(principal(BOB), limit(BOB, 'sell', '0.1', price, `b-last-${seq}`));
      const buy = await book.place(principal(CAROL), limit(CAROL, 'buy', '0.1', price, `c-last-${seq}`));
      seq += 1;
      await book.settleFill({ marketId: MARKET, makerOrderId: sell.orderId, takerOrderId: buy.orderId, price, qty: '0.1', sequence: seq });
    }

    it('a stop judged on the last trade fires when the book trades through it, not when the mark does', async () => {
      const positionId = await aliceLong('1');
      const { order: stop } = await orders.create(ALICE, {
        market: SYMBOL,
        kind: 'stop_market',
        side: 'sell',
        quantity: '1',
        triggerPrice: '95',
        clientOrderId: 'last-stop',
        triggerSource: 'last',
      });
      expect(stop).toMatchObject({ status: 'armed', triggerSource: 'last' });
      mark = A('94');
      await orders.evaluate({ enabled: true });
      expect(await conditional(stop.id)).toMatchObject({ status: 'armed' });

      mark = A('100');
      await tradeAt('95');
      const bid = await carolBid('1', '96');
      scriptFill(stop.id, bid, '1', '96');
      await orders.evaluate({ enabled: true });
      expect(await conditional(stop.id)).toMatchObject({ status: 'filled', closedQuantity: '1' });
      expect(await positionOf(positionId)).toMatchObject({ status: 'closed' });
    });

    it('a trailing stop on the last trade trails the trades, and a mark stop beside it does not move', async () => {
      await aliceLong('2');
      const { order: trail } = await orders.create(ALICE, {
        market: SYMBOL,
        kind: 'trailing_stop',
        side: 'sell',
        quantity: '1',
        trailingDistance: '2',
        clientOrderId: 'last-trail',
        triggerSource: 'last',
      });
      expect(trail).toMatchObject({ triggerPrice: '98', trailExtreme: '100', triggerSource: 'last' });
      const { order: onMark } = await orders.create(ALICE, {
        market: SYMBOL,
        kind: 'trailing_stop',
        side: 'sell',
        quantity: '1',
        trailingDistance: '2',
        clientOrderId: 'mark-trail',
      });
      expect(onMark).toMatchObject({ triggerSource: 'mark' });
      await tradeAt('103');
      await orders.evaluate({ enabled: true });
      expect(await conditional(trail.id)).toMatchObject({ status: 'armed', trailExtreme: '103', triggerPrice: '101' });
      expect(await conditional(onMark.id)).toMatchObject({ status: 'armed', trailExtreme: '100', triggerPrice: '98' });
    });

    it('a trigger already reached on its own source is refused; a trade still waiting to settle counts as the last trade', async () => {
      await aliceLong('1');
      const stopAt = (trigger: string, triggerSource: 'mark' | 'last', clientOrderId: string) =>
        orders.create(ALICE, {
          market: SYMBOL,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerPrice: trigger,
          clientOrderId,
          triggerSource,
        });
      await expect(stopAt('101', 'mark', 'crossed-mark')).rejects.toMatchObject({ code: 'trade.conditional_already_crossed' });
      await expect(stopAt('101', 'last', 'crossed-last')).rejects.toMatchObject({ code: 'trade.conditional_already_crossed' });
      expect(await stopAt('95', 'last', 'below-last')).toMatchObject({ order: { status: 'armed' } });
      seq += 1;
      await sql`
        INSERT INTO trade.futures_fill_waits (market_id, engine_sequence, maker_order_id, taker_order_id, price, qty, reason)
        VALUES (${MARKET}, ${seq}, ${randomUUID()}, ${randomUUID()}, 94, 0.1, 'trade.liquidation_in_progress')
      `;
      await expect(stopAt('95', 'last', 'parked-last')).rejects.toMatchObject({ code: 'trade.conditional_already_crossed' });
    });

    it('a last-trade trigger with no trade yet, the unpublished index, and an exit that would enlarge are refused; nothing is stored', async () => {
      await aliceLong('1');
      await expect(
        orders.create(ALICE, {
          market: SYMBOL,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerPrice: '95',
          clientOrderId: 'index-stop',
          triggerSource: 'index',
        }),
      ).rejects.toMatchObject({ code: 'trade.trigger_source_unset' });
      await expect(
        orders.create(ALICE, {
          market: SYMBOL,
          kind: 'stop_market',
          side: 'buy',
          quantity: '1',
          triggerPrice: '105',
          clientOrderId: 'enlarge-stop',
          triggerSource: 'last',
        }),
      ).rejects.toMatchObject({ code: 'trade.conditional_would_increase' });
      await sql`DELETE FROM trade.futures_order_fills WHERE market_id = ${MARKET}`;
      await expect(
        orders.create(ALICE, {
          market: SYMBOL,
          kind: 'stop_market',
          side: 'sell',
          quantity: '1',
          triggerPrice: '95',
          clientOrderId: 'no-trade-stop',
          triggerSource: 'last',
        }),
      ).rejects.toMatchObject({ code: 'trade.last_price_missing' });
      expect(await orders.list(ALICE)).toEqual([]);
    });
  });

  describe('protection attached to an opening order (J-derivatives-03 #4)', () => {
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

    it('arms on what fills, grows as more fills, and is done when the order is', async () => {
      const recorded = await entryWith('entry-1', { takeProfit: '110', stopLoss: '90' });
      expect(recorded).toMatchObject({ status: 'waiting', takeProfit: '110', stopLoss: '90', armedQuantity: '0' });
      expect(await entryWith('entry-1', { takeProfit: '110', stopLoss: '90' })).toMatchObject({ id: recorded!.id });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '100', 'entry-1'));

      await orders.evaluate({ enabled: true });
      expect(await orders.list(ALICE)).toEqual([]);

      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-1-bob'));
      await fill(entry.orderId, bob.orderId, '0.4');
      await orders.evaluate({ enabled: true });
      const positionId = await openLong();
      const tp = `entry:${positionId}:entry-1:tp`;
      const sl = `entry:${positionId}:entry-1:sl`;
      expect((await legsOf())[tp]).toMatchObject({
        status: 'armed',
        kind: 'take_profit',
        quantity: '0.4',
        wholePosition: false,
        triggerPrice: '110',
      });
      expect((await legsOf())[sl]).toMatchObject({
        status: 'armed',
        kind: 'stop_market',
        quantity: '0.4',
        wholePosition: false,
        triggerPrice: '90',
      });
      expect(await entryRow('entry-1')).toMatchObject({ status: 'armed', armedQuantity: '0.4', takeProfitClientOrderId: tp });

      await fill(entry.orderId, bob.orderId, '0.6');
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[tp]).toMatchObject({ status: 'armed', quantity: '1' });
      expect((await legsOf())[sl]).toMatchObject({ status: 'armed', quantity: '1' });
      expect(await entryRow('entry-1')).toMatchObject({ status: 'done', armedQuantity: '1' });

      mark = A('109');
      const bid = await carolBid('1', '110');
      mark = A('111');
      const leg = (await legsOf())[tp]!;
      scriptFill(leg.id, bid, '1', '110');
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[tp]).toMatchObject({ status: 'filled', closedQuantity: '1' });
      expect((await legsOf())[sl]).toMatchObject({ status: 'cancelled' });
    });

    it('fills after a fired leg get a fresh pair on the same position, and a leg the trader cancelled is left alone', async () => {
      const positionId = await aliceLong('1');
      await entryWith('entry-refire', { takeProfit: '110', stopLoss: '90' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '100', 'entry-refire'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-refire-bob'));
      await fill(entry.orderId, bob.orderId, '0.4');
      await orders.evaluate({ enabled: true });
      const tp = `entry:${positionId}:entry-refire:tp`;
      const sl = `entry:${positionId}:entry-refire:sl`;
      expect((await legsOf())[tp]).toMatchObject({ status: 'armed', quantity: '0.4' });

      mark = A('109');
      const bid = await carolBid('0.4', '110');
      mark = A('111');
      scriptFill((await legsOf())[tp]!.id, bid, '0.4', '110');
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[tp]).toMatchObject({ status: 'filled', closedQuantity: '0.4' });
      expect((await legsOf())[sl]).toMatchObject({ status: 'cancelled', cancelReason: 'linked' });
      expect(await positionOf(positionId)).toMatchObject({ status: 'open', size: '1' });

      mark = A('100');
      await fill(entry.orderId, bob.orderId, '0.3');
      await orders.evaluate({ enabled: true });
      const tp1 = `entry:${positionId}:entry-refire:1:tp`;
      const sl1 = `entry:${positionId}:entry-refire:1:sl`;
      expect((await legsOf())[tp1]).toMatchObject({ status: 'armed', quantity: '0.3', triggerPrice: '110', wholePosition: false });
      expect((await legsOf())[sl1]).toMatchObject({ status: 'armed', quantity: '0.3', triggerPrice: '90', wholePosition: false });
      expect(await entryRow('entry-refire')).toMatchObject({
        status: 'armed',
        armedQuantity: '0.7',
        takeProfitClientOrderId: tp1,
        stopLossClientOrderId: sl1,
      });
      await fill(entry.orderId, bob.orderId, '0.1');
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[sl1]).toMatchObject({ status: 'armed', quantity: '0.4' });
      expect((await legsOf())[tp]).toMatchObject({ status: 'filled', quantity: '0.4' });

      await orders.cancel(ALICE, (await legsOf())[sl1]!.id);
      mark = A('109');
      const bid2 = await carolBid('0.4', '110');
      mark = A('111');
      scriptFill((await legsOf())[tp1]!.id, bid2, '0.4', '110');
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[tp1]).toMatchObject({ status: 'filled' });
      mark = A('100');
      await fill(entry.orderId, bob.orderId, '0.2');
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[`entry:${positionId}:entry-refire:2:tp`]).toBeUndefined();
      expect((await legsOf())[`entry:${positionId}:entry-refire:2:sl`]).toBeUndefined();
      expect(await entryRow('entry-refire')).toMatchObject({ status: 'done', armedQuantity: '1', takeProfitClientOrderId: tp1 });
    });

    it('covers only what the order filled, not the position it added to', async () => {
      const positionId = await aliceLong('1');
      await entryWith('entry-add', { stopLoss: '90' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '0.5', '100', 'entry-add'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '0.5', '100', 'entry-add-bob'));
      await fill(entry.orderId, bob.orderId, '0.5');
      await orders.evaluate({ enabled: true });
      expect(await positionOf(positionId)).toMatchObject({ size: '1.5' });
      const [leg] = await orders.list(ALICE);
      expect(leg).toMatchObject({ attachment: 'stop_loss', quantity: '0.5', wholePosition: false, positionId });
    });

    it('an order that ends with no fill arms nothing', async () => {
      await entryWith('entry-none', { takeProfit: '110' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '99', 'entry-none'));
      await sql`UPDATE trade.futures_orders SET status = 'cancelled', engine_filled_qty = 0 WHERE id = ${entry.orderId}`;
      await orders.evaluate({ enabled: true });
      expect(await orders.list(ALICE)).toEqual([]);
      expect(await entryRow('entry-none')).toMatchObject({ status: 'not_filled' });
    });

    it('a cancelled order with a fill still settling waits for it before it is done', async () => {
      await entryWith('entry-late', { stopLoss: '90' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '100', 'entry-late'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-late-bob'));
      await fill(entry.orderId, bob.orderId, '0.3');
      await sql`UPDATE trade.futures_orders SET status = 'cancelled', engine_filled_qty = 0.7 WHERE id = ${entry.orderId}`;
      await orders.evaluate({ enabled: true });
      expect(await entryRow('entry-late')).toMatchObject({ status: 'armed', armedQuantity: '0.3' });
      await fill(entry.orderId, bob.orderId, '0.4');
      await orders.evaluate({ enabled: true });
      expect(await entryRow('entry-late')).toMatchObject({ status: 'done', armedQuantity: '0.7' });
      expect((await orders.list(ALICE))[0]).toMatchObject({ quantity: '0.7' });
    });

    it('a position closed before the fill was armed leaves nothing armed once the order is over', async () => {
      await entryWith('entry-gone', { takeProfit: '110' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '100', 'entry-gone'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-gone-bob'));
      await fill(entry.orderId, bob.orderId, '1');
      await sql`UPDATE trade.positions SET status = 'closed' WHERE user_id = ${ALICE}`;
      await orders.evaluate({ enabled: true });
      expect(await orders.list(ALICE)).toEqual([]);
      expect(await entryRow('entry-gone')).toMatchObject({ status: 'no_position' });
    });

    it('stays live while the order works with nothing open, and arms a new pair for the fills in a new position only', async () => {
      await entryWith('entry-again', { takeProfit: '110', stopLoss: '90' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '100', 'entry-again'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-again-bob'));
      await fill(entry.orderId, bob.orderId, '0.3');
      await orders.evaluate({ enabled: true });
      const first = await openLong();
      expect((await legsOf())[`entry:${first}:entry-again:tp`]).toMatchObject({ status: 'armed', quantity: '0.3' });

      await sql`UPDATE trade.positions SET status = 'closed' WHERE id = ${first}`;
      await sql`
        UPDATE trade.futures_conditional_orders SET status = 'cancelled', cancel_reason = 'position_closed'
        WHERE position_id = ${first}
      `;
      await fill(entry.orderId, bob.orderId, '0.2');
      const second = await openLong();
      expect(second).not.toBe(first);
      expect(await aliceLong('2')).toBe(second);
      await orders.evaluate({ enabled: true });
      expect((await legsOf())[`entry:${second}:entry-again:tp`]).toMatchObject({ status: 'armed', quantity: '0.2' });
      expect((await legsOf())[`entry:${second}:entry-again:sl`]).toMatchObject({ status: 'armed', quantity: '0.2' });
      expect(await entryRow('entry-again')).toMatchObject({
        status: 'armed',
        armedQuantity: '0.5',
        takeProfitClientOrderId: `entry:${second}:entry-again:tp`,
      });

      await sql`UPDATE trade.positions SET status = 'closed' WHERE id = ${second}`;
      await fill(entry.orderId, bob.orderId, '0.1');
      await sql`UPDATE trade.positions SET status = 'closed' WHERE user_id = ${ALICE} AND status = 'open'`;
      await orders.evaluate({ enabled: true });
      expect(await entryRow('entry-again')).toMatchObject({ status: 'armed', armedQuantity: '0.6' });
    });

    it('an order that never appears closes the row not_placed, and the same request sent again reopens it', async () => {
      const waiting = conditionalService(undefined, { entryOrderWaitMs: 0 });
      await entryWith('entry-never', { stopLoss: '90' });
      await waiting.evaluate({ enabled: true });
      expect(await entryRow('entry-never')).toMatchObject({ status: 'not_placed' });
      expect(await entryWith('entry-never', { stopLoss: '90' })).toMatchObject({ status: 'waiting' });
      await orders.evaluate({ enabled: true });
      expect(await entryRow('entry-never')).toMatchObject({ status: 'waiting' });
      const entry = await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '100', 'entry-never'));
      const bob = await book.place(principal(BOB), limit(BOB, 'sell', '1', '100', 'entry-never-bob'));
      await fill(entry.orderId, bob.orderId, '1');
      await waiting.evaluate({ enabled: true });
      expect(await entryRow('entry-never')).toMatchObject({ status: 'done', armedQuantity: '1' });
    });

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
      mark = A('115');
      expect(await entryWith('reused', { takeProfit: '110' })).toMatchObject({ clientOrderId: 'reused' });
      mark = A('100');
      await book.place(principal(ALICE), limit(ALICE, 'buy', '1', '99', 'placed-bare'));
      await expect(entryWith('placed-bare', { stopLoss: '90' })).rejects.toMatchObject({ code: 'trade.client_order_id_conflict' });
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
