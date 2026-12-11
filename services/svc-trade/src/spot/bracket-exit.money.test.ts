import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { formatAmount, MemoryLedger, parseAmount as amt, recipes, userAvailable, orderHoldAccount } from '@intafaced/ledger-client';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor, PUBLISHED_TEST_FEE_SCHEDULE } from './testing.js';
import { type Market } from './types.js';
import { carryPlacementBody } from './placement-extras.js';
import { withOcoPlace } from './oco-place.js';
import { withPostOnlyPlace } from './post-only-place.js';
import { withIcebergPlace } from './iceberg-place.js';
import { withStopLimitPlace } from './stop-limit-place.js';
import { withBracketPlace } from './bracket-place.js';
import { withOcoCancel } from './oco-cancel.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredTradeService = layeredTradeService(
  withOcoPlace,
  withPostOnlyPlace,
  withIcebergPlace,
  withStopLimitPlace,
  withBracketPlace,
  withOcoCancel,
);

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
      `H8a: svc-trade bracket-exit is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

describe('svc-trade bracket: entry, then one sell OCO for what was received (H8a PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let matching: StubMatching;
  let trade: TradeService;
  let btcusdt: Market;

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

  async function fund(userId: string, assetId: string, amount: string) {
    await ledger.post(
      recipes.deposit({ userId, assetId, amount: amt(amount), rail: 'test', railRef: `${userId}:${assetId}:${amount}:${Math.random()}` }),
    );
  }
  const avail = async (userId: string, assetId: string) => formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
  const heldFor = async (userId: string, assetId: string, orderId: string) =>
    formatAmount((await ledger.balance(orderHoldAccount(userId, assetId, orderId))).amount);

  beforeEach(async () => {
    await sql`TRUNCATE trade.order_bracket_intent, trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    matching = new StubMatching();
    trade = new LayeredTradeService(sql, tradeLedgerOver(ledger), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
    });
    btcusdt = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.0001'),
      minQty: amt('0.0001'),
      maxQty: amt('1000'),
      minNotional: amt('1'),
      makerBps: 0,
      takerBps: 0,
    });
  });

  async function setup() {
    await fund(BOB, 'BTC', '1');
    await fund(ALICE, 'USDT', '1000');
    const bob = await trade.placeOrder(principalFor(BOB), {
      marketId: btcusdt.id,
      side: 'sell',
      type: 'limit',
      qty: amt('1'),
      price: amt('100'),
      clientOrderId: 'bob-sell-1',
    });
    return { bob };
  }

  const bracketReq = (extra: Record<string, unknown> = {}) =>
    ({
      marketId: btcusdt.id,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('100'),
      tif: 'IOC',
      clientOrderId: 'br-1',
      bracket: true,
      takeProfit: { stopPrice: '110' },
      stopLoss: { stopPrice: '90' },
      ...extra,
    }) as Parameters<TradeService['placeOrder']>[1];

  const exitSubmits = () => matching.submitted.filter((s) => (s.request as { oco?: boolean }).oco === true);





  async function bobSellsInto(entryId: string, qty: string, clientOrderId: string) {
    await fund(BOB, 'BTC', '1');
    matching.script1((request, next) => {
      const sequence = next();
      return {
        accepted: true,
        sequence,
        fills: [
          {
            sequence: next(),
            makerOrderId: entryId,
            makerAccountId: ALICE,
            takerOrderId: request.orderId,
            takerAccountId: BOB,
            takerSide: 'sell',
            price: '100',
            qty,
          },
        ],
        resting: null,
        rejected: null,
        cancellations: [],
        triggered: [],
      };
    });
    await trade.placeOrder(principalFor(BOB), {
      marketId: btcusdt.id,
      side: 'sell',
      type: 'limit',
      qty: amt(qty),
      price: amt('100'),
      clientOrderId,
      tif: 'IOC',
    });
  }
  const grantRow = async (entryId: string) =>
    (
      await sql<Array<{ grant_claims: unknown; exit_order_id: string | null }>>`
        SELECT grant_claims, exit_order_id FROM trade.order_bracket_intent WHERE order_id = ${entryId}
      `
    )[0];
  const sweepable = (service: TradeService) =>
    service as unknown as { sweepBracketExits: (graceMs: number) => Promise<Record<string, number>> };
  function failNextExitPlace() {
    const own = trade as { placeOrder: TradeService['placeOrder'] };
    const real = LayeredTradeService.prototype.placeOrder;
    own.placeOrder = async function (this: TradeService, principal, input) {
      if (/^(bracket:.+:exit|oto:.+:close)$/.test(input.clientOrderId ?? '')) {
        delete (own as { placeOrder?: unknown }).placeOrder;
        throw new Error('the ledger is unreachable');
      }
      return real.call(this, principal, input);
    };
  }
  function failNextExitSubmit(isExit: (request: Record<string, unknown>) => boolean = (r) => r.oco === true) {
    const realSubmit = matching.submit.bind(matching);
    let armed = true;
    matching.submit = async (marketId, request) => {
      if (armed && isExit(request as unknown as Record<string, unknown>)) {
        armed = false;
        throw new Error('svc-matching is unreachable');
      }
      return realSubmit(marketId, request);
    };
  }












  it("accepts the engine's own self-trade mode said out loud, on the input or in the body, as the desk sends it", async () => {
    const { bob } = await setup();
    matching.scriptFills([{ makerOrderId: bob.id, makerAccountId: BOB, price: '100', qty: '1' }]);
    const input = carryPlacementBody(bracketReq({ stpMode: 'cancel_maker' }) as never, {
      ...bracketReq(),
      stpMode: 'cancel_maker',
    }) as never;
    const entry = await trade.placeOrder(principalFor(ALICE), input);
    expect(entry.status).toBe('filled');
    expect(exitSubmits()).toHaveLength(1);
  });

  it('refuses any other self-trade mode on a bracket entry', async () => {
    await fund(ALICE, 'USDT', '1000');
    const input = carryPlacementBody(bracketReq() as never, { ...bracketReq(), stpMode: 'cancel_both' }) as never;
    await expect(trade.placeOrder(principalFor(ALICE), input)).rejects.toMatchObject({ code: 'trade.order_type_unsupported' });
    expect(matching.submitted).toHaveLength(0);
  });





  const otoReq = (extra: Record<string, unknown> = {}) =>
    ({
      marketId: btcusdt.id,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('100'),
      tif: 'GTC',
      clientOrderId: 'oto-1',
      oto: true,
      close: { price: '110' },
      ...extra,
    }) as Parameters<TradeService['placeOrder']>[1];
  const closeSubmits = () =>
    matching.submitted.filter(
      (s) =>
        s.request.accountId === ALICE &&
        s.request.side === 'sell' &&
        s.request.type === 'limit' &&
        (s.request as { oco?: boolean }).oco !== true,
    );
  const intentOf = async (entryId: string) =>
    (
      await sql<Array<{ kind: string; take_profit: string; stop_loss: string | null; exit_order_id: string | null }>>`
        SELECT kind, take_profit::text, stop_loss::text, exit_order_id FROM trade.order_bracket_intent WHERE order_id = ${entryId}
      `
    )[0];






});
