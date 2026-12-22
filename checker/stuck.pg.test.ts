// The fresh checker's proof (temporary, never merges): an order whose money is held and whose submit the engine did not
// take. Which of the releases a customer or a staff member has gives the money back, before the cut and after it?
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, orderHoldAccount, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { layeredTradeService } from '../controls/test-admission.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor, PUBLISHED_TEST_FEE_SCHEDULE } from '../spot/testing.js';
import {
  MatchingUnavailableError,
  type EngineCancelResult,
  type EngineSubmitRequest,
  type EngineSubmitResult,
} from '../spot/matching-client.js';
import { orderIdFor } from '../spot/ids.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { MemoryApprovalBook, payloadHash } from './common.js';
import { TradeOpsAdmin } from './service.js';
import { withOptionPlace } from '../spot/option-place.js';
import { withComboPlace } from '../spot/combo-place.js';

const Service = layeredTradeService(withOptionPlace, withComboPlace);
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
const url = (() => {
  const u = new URL(process.env.TEST_DATABASE_URL!);
  u.pathname = '/intafaced_test';
  return u.toString();
})();
const CUT = process.env.CHECKER_SIDE === 'cut';
const ALICE = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const staff = principalFor(OP, ['admin:read', 'admin:write']);
const GONE = ['spread', 'strike', 'expiry', 'exercise', 'combo', 'legs', 'instrument'];

/** `silent`: no answer came and the engine never had the order. Otherwise: the cut's engine refuses a removed field with 400. */
class Engine extends StubMatching {
  readonly taken = new Set<string>();
  constructor(private readonly silent: boolean) {
    super();
  }
  override async submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    const gone = GONE.some((k) => ![undefined, null, false].includes((request as unknown as Record<string, never>)[k]));
    if (this.silent) throw new MatchingUnavailableError('svc-matching orders is unreachable');
    if (CUT && gone) throw new MatchingUnavailableError('svc-matching orders failed (400)');
    this.taken.add(request.orderId);
    return super.submit(marketId, request);
  }
  override async cancel(marketId: string, orderId: string): Promise<EngineCancelResult> {
    if (!this.taken.delete(orderId)) return { cancelled: false, orderId, sequence: null, cancellation: null };
    return super.cancel(marketId, orderId);
  }
}

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase({ service: 'trade', url, migrations });
}, 120_000);
afterAll(async () => void (await db?.drop()), 60_000);

async function follow(name: string, silent: boolean, extra: Record<string, unknown>) {
  await db.sql`TRUNCATE trade.operator_audit, trade.operator_requests, trade.operator_reconcile_sweeps, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
  const ledger = new MemoryLedger();
  const engine = new Engine(silent);
  const trade = new Service(db.sql, tradeLedgerOver(ledger), engine, new StubPerks(), new MemoryEventBus('svc-trade'), {
    marketLifecycle: READY_MARKET_LIFECYCLE,
    spotEnabled: true,
    marketSlippageCapBps: 150,
    feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
  });
  const market = await trade.listMarket({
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
  const book = new MemoryApprovalBook();
  const admin = new TradeOpsAdmin({
    sql: db.sql,
    approvals: book,
    reconcileOrder: (id, opts) => trade.reconcileOrder(id, opts),
    cancelOrder: async (id, userId) => void (await trade.cancelOrder(principalFor(userId), id)),
    sweepEnabled: true,
    sweepLimit: 100,
    sweepMinAgeSeconds: 60,
    engineLiveOrderIds: async () => new Set(engine.taken),
  });
  await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('1000'), rail: 'test', railRef: randomUUID() }));
  const id = orderIdFor(ALICE, market.id, name);
  const said = async (f: () => Promise<unknown>) => {
    try {
      const x = (await f()) as Partial<Record<'status' | 'action' | 'results' | 'released' | 'booked', unknown>> | null;
      return JSON.stringify(x?.status ?? x?.action ?? x?.results ?? x?.released ?? x?.booked ?? 'ok', (_k, v) =>
        typeof v === 'bigint' ? String(v) : v,
      ).slice(0, 160);
    } catch (e) {
      return `refused ${(e as { code?: string }).code ?? ''} ${(e as Error).message.slice(0, 90)}`;
    }
  };
  const line = async (step: string, answer: string) => {
    const held = formatAmount((await ledger.balance(orderHoldAccount(ALICE, 'USDT', id))).amount);
    const [row] = await db.sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${id}`;
    console.log(`PROOF ${process.env.CHECKER_SIDE} | ${name} | ${step} | held ${held} | ${row?.status ?? 'no order'} | ${answer}`);
    return held;
  };
  const later = async () => {
    await db.sql`UPDATE trade.orders SET updated_at = now() - interval '2 hours', engine_absent_since = CASE WHEN engine_absent_since IS NULL THEN NULL ELSE now() - interval '2 hours' END WHERE id = ${id}`;
    await db.sql`UPDATE trade.operator_sweep_sightings SET first_seen_at = now() - interval '1 hour' WHERE order_id = ${id}`;
  };
  await line(
    'placed',
    await said(() =>
      trade.placeOrder(principalFor(ALICE), {
        marketId: market.id,
        side: 'buy',
        type: 'limit',
        qty: amt('1'),
        price: amt('100'),
        clientOrderId: name,
        ...extra,
      }),
    ),
  );
  for (const n of [1, 2]) {
    await later();
    await line(`customer cancels ${n}`, await said(() => trade.cancelOrder(principalFor(ALICE), id)));
  }
  await later();
  const reason = 'release it';
  const scope = `market:${market.id}|account:`;
  book.put({
    approvalId: 'a',
    actionType: 'trade.mass_cancel',
    targetService: 'svc-trade',
    targetId: scope,
    expectedVersion: '0',
    payloadHash: payloadHash({ actionType: 'trade.mass_cancel', scope, reason }),
    requesterId: OP,
    approverId: APPROVER,
  });
  await line(
    'staff cancel the market',
    await said(() => admin.massCancel(staff, { market: market.id, reason, approvalId: 'a', clientRequestId: 'mass-cancel-1' })),
  );
  for (const n of [1, 2, 3]) {
    await later();
    await line(`staff sweep ${n}`, await said(() => admin.startReconcileSweep(staff, { clientRequestId: `sweep-number-${n}`, reason })));
  }
  for (const job of ['sweepHoldUnknown', 'sweepUnbookedFills', 'checkClosedOrderHolds'] as const) {
    await later();
    await line(`job ${job}`, await said(() => trade[job]()));
  }
  let held = await line('before the staff release of one order', '');
  const one = (admin as unknown as { reconcile?: (p: typeof staff, i: { orderId: string; clientRequestId: string }) => Promise<unknown> })
    .reconcile;
  if (one)
    for (const n of [1, 2]) {
      held = await line(
        `staff release one order ${n}`,
        await said(() => one.call(admin, staff, { orderId: id, clientRequestId: `one-order-${n}` })),
      );
      await later();
    }
  else console.log(`PROOF ${process.env.CHECKER_SIDE} | ${name} | there is no staff release of one order`);
  return held;
}

it('an order the engine never answered', async () => {
  expect(await follow('no-answer', true, {})).toBe('0');
}, 60_000);
it('a combination order', async () => {
  const legs = [
    { name: 'a', ratio: amt('1'), strike: amt('100'), expiry: '2030-01-01' },
    { name: 'b', ratio: amt('-1'), strike: amt('110'), expiry: '2030-01-01' },
  ];
  expect(await follow('combination', false, { combo: true, legs })).toBe('0');
}, 60_000);
it('an option order', async () => {
  expect(await follow('option', false, { strike: amt('100'), expiry: '2030-01-01T00:00:00.000Z' })).toBe('0');
}, 60_000);
