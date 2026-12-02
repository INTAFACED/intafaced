/**
 * An order whose `order.hold` post is unanswered leaves a `hold_unknown` row.
 * When the sweep or a same-key retry finds the hold booked (or re-posts an
 * absent hold inside the in-flight bound), recovery must submit the exact
 * matching-engine request the customer placed — trailing stop `trail`/`mark`,
 * GTD/GTT `expireAt`, iceberg `displayQty`, and all-or-none `aon` — never a
 * plain live limit with those terms dropped.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { testPostgres } from '@intafaced/db/test-postgres';
import { MemoryEventBus } from '@intafaced/events';
import {
  formatAmount,
  MemoryLedger,
  orderHoldAccount,
  parseAmount as amt,
  recipes,
  userAvailable,
  type LedgerClient,
  type LedgerTx,
  type PostRequest,
} from '@intafaced/ledger-client';
import { layeredTradeService, TradeService } from '../controls/test-admission.js';
import type { QuotedMarkSource } from '../futures/liquidation-tick.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { withAonPlace } from './aon-place.js';
import { withGtdGttPlace } from './gtd-gtt-place.js';
import type { HoldUnknownAlert } from './hold-outcome.js';
import { withIcebergPlace } from './iceberg-place.js';
import { withOcoPlace } from './oco-place.js';
import { withStopLimitPlace } from './stop-limit-place.js';
import { principalFor, PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks } from './testing.js';
import { withTrailingStopPlace } from './trailing-stop-place.js';
import type { Market } from './types.js';

const LayeredTradeService = layeredTradeService(
  withGtdGttPlace,
  withIcebergPlace,
  withStopLimitPlace,
  withTrailingStopPlace,
  withAonPlace,
  withOcoPlace,
);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const PG_IMAGE = 'postgres:16-alpine';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres(PG_IMAGE)
    .withDatabase('intafaced_hold_unknown_terms_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => container.stop() };
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const EXPIRE_GTD = '2026-12-10T00:00:00.000Z';
const EXPIRE_GTT = '2026-12-10T01:00:00.000Z';

function lostConnection(): Error {
  return Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' });
}

function holdLedger(
  inner: MemoryLedger,
  hooks: {
    onHoldPost?: (book: () => Promise<LedgerTx>) => Promise<LedgerTx>;
    onReadKey?: (key: string) => Promise<LedgerTx | null>;
  },
): LedgerClient {
  return {
    post: (req: PostRequest) => {
      if (req.reason === 'order.hold' && hooks.onHoldPost) return hooks.onHoldPost(() => inner.post(req));
      return inner.post(req);
    },
    balance: (ref) => inner.balance(ref),
    balances: (ownerType, ownerId) => inner.balances(ownerType, ownerId),
    getTx: (id) => inner.getTx(id),
    getTxByKey: (key) => (hooks.onReadKey ? hooks.onReadKey(key) : inner.getTxByKey(key)),
  };
}

describe('H8a money suite is not skip-green', () => {
  it('contains no skip-green escape hatches', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-trade hold_unknown recovery preserves placement terms (PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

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

  let inner: MemoryLedger;
  let matching: StubMatching;
  let btcusdt: Market;
  let alerts: HoldUnknownAlert[];

  async function fund(userId: string, assetId: string, amount: string) {
    await inner.post(
      recipes.deposit({
        userId,
        assetId,
        amount: amt(amount),
        rail: 'test',
        railRef: `${userId}:${assetId}:${amount}:${Math.random()}`,
      }),
    );
  }

  const avail = async (userId: string, assetId: string) => formatAmount((await inner.balance(userAvailable(userId, assetId))).amount);
  const heldFor = async (userId: string, assetId: string, orderId: string) =>
    formatAmount((await inner.balance(orderHoldAccount(userId, assetId, orderId))).amount);
  const postsWithReason = (reason: string) => inner.journal().filter((tx) => tx.reason === reason);

  function serviceWithBookedHoldUnknown(opts: { trailingMarkSource?: QuotedMarkSource } = {}) {
    let reads = 0;
    const client = holdLedger(inner, {
      onHoldPost: async (book) => {
        await book();
        throw lostConnection();
      },
      onReadKey: async (key) => {
        reads += 1;
        if (reads === 1) throw lostConnection();
        return inner.getTxByKey(key);
      },
    });
    return new LayeredTradeService(sql, tradeLedgerOver(client), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
      onHoldUnknownAlert: (alert) => alerts.push(alert),
      ...(opts.trailingMarkSource ? { trailingMarkSource: opts.trailingMarkSource } : {}),
    });
  }

  beforeEach(async () => {
    await sql`TRUNCATE trade.order_oco_intent, trade.order_stop_trigger, trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    inner = new MemoryLedger();
    matching = new StubMatching();
    alerts = [];
    const setupSvc = new LayeredTradeService(sql, tradeLedgerOver(inner), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
    });
    btcusdt = await setupSvc.listMarket({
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
  });

  it('sweep submits a booked hold_unknown trailing stop as a stop with its trail and mark, not as a live limit', async () => {
    await fund(ALICE, 'BTC', '2');
    const svc = serviceWithBookedHoldUnknown();

    await expect(
      svc.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'sell',
        type: 'stop',
        qty: amt('1'),
        price: amt('60000'),
        clientOrderId: 'ts-hold-unknown-sweep',
        trail: amt('500'),
        mark: amt('60000'),
      } as unknown as Parameters<TradeService['placeOrder']>[1]),
    ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

    expect(matching.submitted).toHaveLength(0);
    const [stuck] = await sql<Array<{ id: string; status: string }>>`
      SELECT id, status::text FROM trade.orders WHERE client_order_id = 'ts-hold-unknown-sweep'
    `;
    expect(stuck?.status).toBe('hold_unknown');
    expect(await heldFor(ALICE, 'BTC', stuck!.id)).toBe('1');

    const swept = await svc.sweepHoldUnknown();

    expect(swept.booked).toEqual([stuck!.id]);
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      orderId: stuck!.id,
      type: 'stop',
      side: 'sell',
      qty: '1',
      price: null,
      trail: '500',
      mark: '60000',
    });
    expect(await heldFor(ALICE, 'BTC', stuck!.id)).toBe('1');
    expect(postsWithReason('order.hold')).toHaveLength(1);
    expect(postsWithReason('order.hold.released')).toHaveLength(0);
  });

  it('same-key retry submits a booked hold_unknown trailing stop with its original server mark and trail', async () => {
    await fund(ALICE, 'BTC', '2');
    let currentMark = amt('60000');
    const source = { quote: async () => ({ price: currentMark }) } as unknown as QuotedMarkSource;
    const svc = serviceWithBookedHoldUnknown({ trailingMarkSource: source });

    const input = {
      marketId: btcusdt.id,
      side: 'sell',
      type: 'stop',
      qty: amt('1'),
      price: amt('60000'),
      clientOrderId: 'ts-hold-unknown-retry',
      trail: amt('500'),
    } as unknown as Parameters<TradeService['placeOrder']>[1];

    await expect(svc.placeOrder(principalFor(ALICE), input)).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    expect(matching.submitted).toHaveLength(0);

    // Server mark moves before the caller retries with the same key; recovery must keep the admitted mark.
    currentMark = amt('62000');
    const recovered = await svc.placeOrder(principalFor(ALICE), input);

    expect(recovered.status).toBe('open');
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      orderId: recovered.id,
      type: 'stop',
      price: null,
      trail: '500',
      mark: '60000',
    });
    expect(postsWithReason('order.hold')).toHaveLength(1);
  });

  it('sweep and same-key retry preserve GTD and GTT expireAt on recovered hold_unknown orders', async () => {
    await fund(ALICE, 'USDT', '1000');
    const sweepSvc = serviceWithBookedHoldUnknown();

    await expect(
      sweepSvc.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('1'),
        price: amt('100'),
        tif: 'GTD',
        expireAt: EXPIRE_GTD,
        clientOrderId: 'gtd-hold-unknown-sweep',
      } as unknown as Parameters<TradeService['placeOrder']>[1]),
    ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

    const swept = await sweepSvc.sweepHoldUnknown();
    expect(swept.booked).toHaveLength(1);
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      tif: 'GTD',
      expireAt: EXPIRE_GTD,
    });

    matching.submitted.length = 0;
    const retrySvc = serviceWithBookedHoldUnknown();
    const gttInput = {
      marketId: btcusdt.id,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('100'),
      tif: 'GTT',
      expireAt: EXPIRE_GTT,
      clientOrderId: 'gtt-hold-unknown-retry',
    } as unknown as Parameters<TradeService['placeOrder']>[1];

    await expect(retrySvc.placeOrder(principalFor(ALICE), gttInput)).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    const recovered = await retrySvc.placeOrder(principalFor(ALICE), gttInput);
    expect(recovered.status).toBe('open');
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      tif: 'GTT',
      expireAt: EXPIRE_GTT,
    });
  });

  it('sweep and absent-hold same-key retry preserve iceberg displayQty on recovered hold_unknown orders', async () => {
    await fund(ALICE, 'USDT', '3000');
    const sweepSvc = serviceWithBookedHoldUnknown();

    await expect(
      sweepSvc.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('10'),
        price: amt('100'),
        clientOrderId: 'ice-hold-unknown-sweep',
        iceberg: true,
        displayQty: amt('2'),
      } as unknown as Parameters<TradeService['placeOrder']>[1]),
    ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

    const swept = await sweepSvc.sweepHoldUnknown();
    expect(swept.booked).toHaveLength(1);
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      qty: '10',
      iceberg: true,
      displayQty: '2',
    });

    // Absent hold inside in-flight bound: same-key retry re-posts order.hold and then submits with iceberg terms intact.
    matching.submitted.length = 0;
    let attempts = 0;
    const absentClient = holdLedger(inner, {
      onHoldPost: async (book) => {
        attempts += 1;
        if (attempts === 1) throw new DOMException('timed out', 'TimeoutError');
        return book();
      },
    });
    const repostSvc = new LayeredTradeService(
      sql,
      tradeLedgerOver(absentClient),
      matching,
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
      {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 200,
        onHoldUnknownAlert: (alert) => alerts.push(alert),
      },
    );
    const iceInput = {
      marketId: btcusdt.id,
      side: 'buy',
      type: 'limit',
      qty: amt('10'),
      price: amt('100'),
      clientOrderId: 'ice-hold-unknown-repost',
      iceberg: true,
      displayQty: amt('3'),
    } as unknown as Parameters<TradeService['placeOrder']>[1];

    await expect(repostSvc.placeOrder(principalFor(ALICE), iceInput)).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    const recovered = await repostSvc.placeOrder(principalFor(ALICE), iceInput);
    expect(recovered.status).toBe('open');
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      qty: '10',
      iceberg: true,
      displayQty: '3',
    });
    expect(await avail(ALICE, 'USDT')).toBe('1000');
  });

  it('sweep and same-key retry preserve all-or-none on recovered hold_unknown orders', async () => {
    await fund(ALICE, 'USDT', '3000');
    const sweepSvc = serviceWithBookedHoldUnknown();

    await expect(
      sweepSvc.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('10'),
        price: amt('100'),
        clientOrderId: 'aon-hold-unknown-sweep',
        aon: true,
      } as unknown as Parameters<TradeService['placeOrder']>[1]),
    ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

    const swept = await sweepSvc.sweepHoldUnknown();
    expect(swept.booked).toHaveLength(1);
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      qty: '10',
      aon: true,
    });

    matching.submitted.length = 0;
    const retrySvc = serviceWithBookedHoldUnknown();
    const aonInput = {
      marketId: btcusdt.id,
      side: 'buy',
      type: 'limit',
      qty: amt('5'),
      price: amt('100'),
      clientOrderId: 'aon-hold-unknown-retry',
      aon: true,
    } as unknown as Parameters<TradeService['placeOrder']>[1];

    await expect(retrySvc.placeOrder(principalFor(ALICE), aonInput)).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    const recovered = await retrySvc.placeOrder(principalFor(ALICE), aonInput);
    expect(recovered.status).toBe('open');
    expect(matching.submitted).toHaveLength(1);
    expect(matching.submitted[0]?.request).toMatchObject({
      qty: '5',
      aon: true,
    });
  });
});
