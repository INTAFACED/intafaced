import { PositionService } from '../controls/test-admission.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
} from '@intafaced/ledger-client';
import { MemoryEventBus } from '@intafaced/events';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { LIQUIDATION_IN_PROGRESS } from './position-service.js';
import { sqlLiquidationRungStore } from './tick-stores.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
const H8A_IMAGE = 'postgres:16-alpine';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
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
      `H8a: svc-trade position-service liquidation hold is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-08-06T12:00:00.000Z');
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SYMBOL = 'BTC/USDT-PERP';

describe('position-service: liquidation hold (Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let marks: ReturnType<typeof memoryMarkBook>;
  let positions: PositionService;

  const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
  const feed = (price: string) => marks.set({ marketId: MARKET, price, quality: 'mid', asOfMs: NOW.getTime() });
  const build = (ladder?: ConstructorParameters<typeof PositionService>[2]['ladder']) =>
    new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus: new MemoryEventBus('svc-trade'),
      now: () => NOW,
      ...(ladder ? { ladder } : {}),
    });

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

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets, trade.liquidation_rungs, trade.liquidation_attempts RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    marks = memoryMarkBook();
    positions = build();
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (${MARKET}, ${SYMBOL}, 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now())
    `;
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${Math.random()}` }),
    );
    const seed = `pot-seed-${randomUUID()}`;
    await ledger.post(recipes.deposit({ userId: BOB, assetId: 'USDT', amount: amt('1000'), rail: 'test', railRef: `pot-${seed}` }));
    await ledger.post(
      recipes.feeCharge({
        chargeId: seed,
        userId: BOB,
        module: 'trade',
        mode: 'asset',
        assetId: 'USDT',
        amount: amt('1000'),
      }),
    );
    feed('50000');
  });

  const owner = new Map<string, string>();
  let userSeq = 0;
  async function openPosition(who: 'alice' | 'new' = 'alice') {
    const userId = who === 'alice' ? ALICE : `33333333-3333-4333-8333-${String(++userSeq).padStart(12, '0')}`;
    if (who === 'new') {
      await ledger.post(recipes.deposit({ userId, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${userId}` }));
    }
    const pos = await positions.open({
      clientOpenId: `open-${randomUUID()}`,
      userId,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await positions.addIsolatedMargin({
      userId,
      symbol: SYMBOL,
      positionId: pos.id!,
      amount: amt('2500'),
      clientAdjustmentId: `seed-${pos.id}`,
    });
    owner.set(pos.id!, userId);
    return pos.id!;
  }

  let rungSeq = 0;
  async function putRung(positionId: string, kind: 'partial' | 'closing', state: string, createdAt?: string) {
    const rungId = randomUUID();
    await sql`
      INSERT INTO trade.liquidation_rungs (rung_id, position_id, liquidation_id, kind, from_size, from_margin, plan, state, created_at)
      VALUES (${rungId}, ${positionId}, ${`liq:${positionId}`}, ${kind}, '1', '7500', ${sql.json({} as never)}, ${state},
              ${createdAt ?? new Date(NOW.getTime() + ++rungSeq * 1000).toISOString()})
    `;
    return rungId;
  }
  const setState = (rungId: string, state: string) => sql`UPDATE trade.liquidation_rungs SET state = ${state} WHERE rung_id = ${rungId}`;

  const ownerOf = (id: string) => owner.get(id) ?? ALICE;
  const pot = async (id: string) => formatAmount((await ledger.balance(positionCollateralAccount(ownerOf(id), 'USDT', id))).amount);
  const available = async () => formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount);
  const rowMargin = async (id: string) => {
    const [r] = await sql<{ margin_current: string }[]>`SELECT margin_current FROM trade.positions WHERE id = ${id}`;
    return formatAmount(amt(r!.margin_current));
  };
  const common = (id: string) => ({ userId: ownerOf(id), symbol: SYMBOL, positionId: id });
  const reduce = (id: string, clientAdjustmentId?: string) =>
    positions.reduceIsolatedMargin({ ...common(id), amount: amt('100'), ...(clientAdjustmentId ? { clientAdjustmentId } : {}) });
  const add = (id: string, clientAdjustmentId?: string) =>
    positions.addIsolatedMargin({ ...common(id), amount: amt('100'), ...(clientAdjustmentId ? { clientAdjustmentId } : {}) });
  const lever = (id: string) => positions.setLeverage({ ...common(id), leverage: amt('8') });
  const refused = (code: string) => ({ code, status: 409 });

  describe('a LIVE rung', () => {
    for (const state of ['planned', 'posted'] as const) {
      it(`${state} PARTIAL rung: close, reduce and setLeverage are refused 409 liquidation_in_progress, nothing posts; add-margin still works`, async () => {
        const id = await openPosition();
        const rung = await putRung(id, 'partial', state);
        const potBefore = await pot(id);
        const availableBefore = await available();

        await expect(positions.close(ownerOf(id), id)).rejects.toMatchObject({
          ...refused(LIQUIDATION_IN_PROGRESS),
          rung: 'partial',
          addMarginAllowed: true,
        });
        await expect(reduce(id)).rejects.toMatchObject(refused(LIQUIDATION_IN_PROGRESS));
        await expect(lever(id)).rejects.toMatchObject(refused(LIQUIDATION_IN_PROGRESS));
        expect(await pot(id)).toBe(potBefore);
        expect(await available()).toBe(availableBefore);
        const [row] = await sql<{ status: string; margin_adjust_request: string | null }[]>`
          SELECT status, margin_adjust_request FROM trade.positions WHERE id = ${id}`;
        expect(row).toMatchObject({ status: 'open', margin_adjust_request: null });

        const added = await add(id);
        expect(added.collateral).toBe('7600');

        await setState(rung, 'applied');
        expect((await reduce(id)).collateral).toBe('7500');
        expect((await lever(id)).leverage).toBe('8');
        expect((await positions.close(ownerOf(id), id)).status).toBe('closed');
      });
    }

    it('a CLOSING rung also refuses add-margin: it would strand the added margin in the pot', async () => {
      const id = await openPosition();
      const rung = await putRung(id, 'closing', 'posted');
      await expect(add(id)).rejects.toMatchObject({
        ...refused(LIQUIDATION_IN_PROGRESS),
        rung: 'closing',
        addMarginAllowed: false,
        message: 'a liquidation of this position is in progress (closing rung) — retry in a moment',
      });
      await expect(reduce(id)).rejects.toMatchObject(refused(LIQUIDATION_IN_PROGRESS));
      await expect(positions.close(ownerOf(id), id)).rejects.toMatchObject(refused(LIQUIDATION_IN_PROGRESS));
      expect(await pot(id)).toBe('7500');
      await setState(rung, 'applied');
      expect((await add(id)).collateral).toBe('7600');
    });


  });




  describe('exactly one of "a trader mutation" and "a rung beginning" wins (the shared row lock)', () => {

    function buildWithSql(customSql: typeof sql) {
      return new PositionService(customSql, tradeLedgerOver(ledger), {
        marks: marks.source(),
        profitSource: profitSourceFromConfig(PROFIT_SOURCE),
        maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
        bus: new MemoryEventBus('svc-trade'),
        now: () => NOW,
      });
    }

    function beginInput(id: string, kind: 'partial' | 'closing' | 'matched', fromMargin = amt('7500')) {
      return {
        rungId: randomUUID(),
        positionId: id,
        liquidationId: `liq:${id}`,
        kind,
        fromSize: amt('1'),
        fromMargin,
        plan: {
          calls: [],
          sizeClosed: kind === 'partial' ? amt('0.1') : amt('1'),
          marginRemaining: kind === 'partial' ? amt('7000') : 0n,
          marginTaken: kind === 'partial' ? amt('500') : fromMargin,
          releaseShort: 0n,
          lossShort: 0n,
          reason: kind === 'partial' ? ('ladder_partial' as const) : ('bankrupt_full_close' as const),
          fromInsurance: 0n,
          marginAsset: 'USDT',
        },
      };
    }

    for (const kind of ['partial', 'closing'] as const) {
      it(`deterministic: ${kind} store.begin between reduceIsolatedMargin Tx 2a and Tx 2b returns changed while margin_adjust_request is set`, async () => {
        const id = await openPosition('new');
        const store = sqlLiquidationRungStore(sql);
        let beginCalls = 0;
        let begunMidFlight: Awaited<ReturnType<typeof store.begin>> | undefined;
        let sawStampedAttempt = false;

        const proxiedSql = new Proxy(sql, {
          get(target, prop, receiver) {
            if (prop === 'begin') {
              return async (...args: Parameters<typeof sql.begin>) => {
                beginCalls += 1;
                if (beginCalls === 3) {
                  const [pos] = await sql<{ margin_adjust_request: string | null; margin_current: string }[]>`
                    SELECT margin_adjust_request, margin_current FROM trade.positions WHERE id = ${id}
                  `;
                  const [adj] = await sql<{ post_attempted_at: Date | null }[]>`
                    SELECT post_attempted_at FROM trade.position_margin_adjustments
                    WHERE position_id = ${id} AND status = 'pending'
                  `;
                  expect(pos!.margin_adjust_request).not.toBeNull();
                  expect(formatAmount(amt(pos!.margin_current))).toBe('7500');
                  expect(adj?.post_attempted_at).not.toBeNull();
                  sawStampedAttempt = true;
                  begunMidFlight = await store.begin(beginInput(id, kind));
                  expect(begunMidFlight).toEqual({ status: 'changed' });
                }
                return target.begin(...args);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });

        const reduced = await buildWithSql(proxiedSql).reduceIsolatedMargin({
          ...common(id),
          amount: amt('100'),
          clientAdjustmentId: `det-${kind}-${id}`,
        });

        expect(sawStampedAttempt).toBe(true);
        expect(begunMidFlight).toEqual({ status: 'changed' });
        expect(reduced.collateral).toBe('7400');
        expect(await store.findLive(id)).toBeNull();
        expect(await pot(id)).toBe('7400');
        expect(await rowMargin(id)).toBe('7400');

        const after = await store.begin(beginInput(id, kind, amt('7400')));
        expect(after.status).toBe('created');
      });
    }

    for (const op of [
      {
        name: 'reduceIsolatedMargin',
        run: (svc: PositionService, id: string) =>
          svc.reduceIsolatedMargin({ ...common(id), amount: amt('100'), clientAdjustmentId: `det-matched-reduce-${id}` }),
      },
      {
        name: 'addIsolatedMargin',
        run: (svc: PositionService, id: string) =>
          svc.addIsolatedMargin({ ...common(id), amount: amt('100'), clientAdjustmentId: `det-matched-add-${id}` }),
      },
      {
        name: 'setLeverage',
        run: (svc: PositionService, id: string) =>
          svc.setLeverage({ ...common(id), leverage: amt('8'), clientAdjustmentId: `det-matched-lev-${id}` }),
      },
    ]) {
      it(`deterministic: matched store.begin between ${op.name} Tx 2a and Tx 2b wins and Tx 2b refuses liquidation_in_progress without posting`, async () => {
        const id = await openPosition('new');
        const store = sqlLiquidationRungStore(sql);
        let beginCalls = 0;
        let begunMidFlight: Awaited<ReturnType<typeof store.begin>> | undefined;
        let sawStampedAttempt = false;

        const proxiedSql = new Proxy(sql, {
          get(target, prop, receiver) {
            if (prop === 'begin') {
              return async (...args: Parameters<typeof sql.begin>) => {
                beginCalls += 1;
                if (beginCalls === 3) {
                  const [pos] = await sql<{ margin_adjust_request: string | null }[]>`
                    SELECT margin_adjust_request FROM trade.positions WHERE id = ${id}
                  `;
                  const [adj] = await sql<{ post_attempted_at: Date | null }[]>`
                    SELECT post_attempted_at FROM trade.position_margin_adjustments
                    WHERE position_id = ${id} AND status = 'pending'
                  `;
                  expect(pos!.margin_adjust_request).not.toBeNull();
                  expect(adj?.post_attempted_at).not.toBeNull();
                  sawStampedAttempt = true;
                  begunMidFlight = await store.begin(beginInput(id, 'matched'));
                }
                return target.begin(...args);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });

        await expect(op.run(buildWithSql(proxiedSql), id)).rejects.toMatchObject(refused(LIQUIDATION_IN_PROGRESS));

        expect(sawStampedAttempt).toBe(true);
        expect(begunMidFlight?.status).toBe('created');
        expect(await pot(id)).toBe('7500');
        expect(await rowMargin(id)).toBe('7500');
        const [row] = await sql<{ margin_adjust_request: string | null }[]>`
          SELECT margin_adjust_request FROM trade.positions WHERE id = ${id}
        `;
        expect(row!.margin_adjust_request).toBeNull();
        const pending = await sql`
          SELECT 1 FROM trade.position_margin_adjustments WHERE position_id = ${id} AND status = 'pending'
        `;
        expect(pending).toHaveLength(0);
      });
    }

    it('an already-live rung still returns live even while margin_adjust_request is set (e.g. addIsolatedMargin on a partial rung)', async () => {
      const id = await openPosition('new');
      const store = sqlLiquidationRungStore(sql);
      const first = await store.begin(beginInput(id, 'partial'));
      expect(first.status).toBe('created');
      await sql`UPDATE trade.positions SET margin_adjust_request = 'add:100' WHERE id = ${id}`;
      const second = await store.begin(beginInput(id, 'partial'));
      expect(second.status).toBe('live');
    });
  });

});
