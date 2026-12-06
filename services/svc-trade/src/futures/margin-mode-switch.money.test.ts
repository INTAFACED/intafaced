/**
 * CARD F2 money proof — margin mode switch refuses (PTX-M08-R02 / R08).
 *
 * Hitch (`checkMarginModeSwitch`) is already on origin/main `margin-mode.ts`.
 * This file does not recut `router.ts`, `trade-service.ts`, `position-service.ts`,
 * `types.ts`, or `ccxt-errors.ts`. POST /positions/margin-mode stays 501 — no
 * live switch product. Mill audits refused attempts. Isolated rows are not
 * one cross book. Owner IM / haircuts stay unset.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import {
  CROSS_MARGIN_UNSUPPORTED,
  MARGIN_MODE_INELIGIBLE,
  MARGIN_MODE_SWITCH_REQUIRES_PREVIEW,
  attemptMarginModeSwitch,
  checkMarginModeSwitch,
  memoryMarginModeSwitchAudit,
  ensureMarginModeSwitchAuditTable,
  readIsolatedMarginAggregation,
  sqlMarginModeSwitchAudit,
} from './margin-mode.js';
import { bootTrade } from '../__tests__/entry.js';
import { LEDGER_CLIENT_ENTRIES, envReadsDuring, loadsRefusing } from './testing/module-fence.js';
import { bootHeaders } from './testing/router-caller.js';
import { refuseArmById } from '../ccxt-capability-matrix.js';
import { presentOpenPositions } from '../private-rest.js';
import { DOOR_USER_ID, doorHeaders, positionsOver, privateRestDoor, storedPositionRow, tradeRouterPaths } from './testing/doors.js';
import type { FuturesJobsDeps } from './futures-jobs.js';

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
      `H8a: svc-trade margin-mode-switch is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-08-06T12:00:00.000Z');
const MARKET_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MARKET_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('margin-mode switch refuse hitch', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });

  it('router.ts has no margin-mode recut', () => {
    // No tRPC procedure switches, previews or aggregates a margin mode: isolated-at-open is the only path.
    expect(tradeRouterPaths().filter((p) => /marginMode|MarginMode|margin_mode|isolatedMargin|crossMargin/.test(p))).toEqual([]);
  });

  it('POST /positions/margin-mode stays 501 — no live switch product', async () => {
    const app = await privateRestDoor();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/positions/margin-mode',
      headers: doorHeaders(),
      payload: { symbol: 'BTC/USDT-PERP', marginMode: 'cross' },
    });
    await app.close();
    expect(res.statusCode).toBe(501);
    expect(res.json()).toMatchObject({ code: 'NotSupported', intafacedCode: 'trade.margin_mode_unsupported' });
    // The published refuse arm says the same.
    expect(refuseArmById('setMarginMode')).toMatchObject({ httpStatus: 501 });
  });

  it('mill attempt is check-then-audit — no ledger post, no margin_mode rewrite', async () => {
    // Every attempt, admitted or refused, writes one audit row with the check's own answer, and nothing else:
    // the mill is handed no ledger and no position store, so it has nothing to post or rewrite with.
    const ledger = new MemoryLedger();
    const audit = memoryMarginModeSwitchAudit();
    const admitted = await attemptMarginModeSwitch(
      { from: 'isolated', to: 'isolated', hasOpenRisk: true, eligible: true, now: NOW },
      audit,
    );
    expect(admitted).toEqual({ ok: true });
    const refused = await attemptMarginModeSwitch({ from: 'isolated', to: 'cross', hasOpenRisk: false, eligible: true, now: NOW }, audit);
    expect(refused).toMatchObject({ ok: false, code: CROSS_MARGIN_UNSUPPORTED });
    expect(await audit.list()).toMatchObject([
      { outcome: 'admitted', code: null, fromMode: 'isolated', toMode: 'isolated' },
      { outcome: 'refused', code: CROSS_MARGIN_UNSUPPORTED, fromMode: 'isolated', toMode: 'cross' },
    ]);
    expect(ledger.journal()).toHaveLength(0);
  });

  it('listOpen / presentOpenPositions do not net isolated IM as a cross book', async () => {
    const a = storedPositionRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', margin_initial: '10000', margin_current: '10000' });
    const b = storedPositionRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', margin_initial: '25000', margin_current: '25000' });
    const { service, feed } = positionsOver([a, b]);
    feed('50000');
    const listed = await service.listOpen(DOOR_USER_ID);
    // Each row keeps its own initial margin; nothing adds them into one cross book.
    expect(listed.map((p) => [p.marginMode, p.initialMargin])).toEqual([
      ['isolated', '10000'],
      ['isolated', '25000'],
    ]);
    expect(JSON.stringify(listed)).not.toMatch(/35000|sharedInitialMargin|crossBook/);
    const wire = presentOpenPositions(listed);
    expect(wire).toEqual(listed.map((p) => ({ ...p, markSource: null })));
    expect(JSON.stringify(wire)).not.toMatch(/35000|sharedInitialMargin/);
  });

  it('owner numbers not invented — no new bps/haircut constants copied into jobs/index', () => {
    // Every refusal the mill can give names its reason without a bps or haircut figure of its own.
    const answers = [
      checkMarginModeSwitch({ from: 'isolated', to: 'cross', hasOpenRisk: false, eligible: true }),
      checkMarginModeSwitch({ from: 'isolated', to: 'portfolio', hasOpenRisk: false, eligible: true }),
      checkMarginModeSwitch({ from: 'isolated', to: 'cash', hasOpenRisk: false, eligible: true }),
      checkMarginModeSwitch({ from: 'isolated', to: 'cross', hasOpenRisk: true, eligible: true }),
      checkMarginModeSwitch({ from: 'isolated', to: 'cross', hasOpenRisk: false }),
    ];
    for (const answer of answers) {
      expect(answer.ok).toBe(false);
      expect(JSON.stringify(answer)).not.toMatch(/\d+\s*bps|haircut\s*[:=]\s*\d/i);
    }
    // The live jobs are assembled from FuturesJobsDeps, which has no margin-mode or haircut slot.
    const base: FuturesJobsDeps = {
      sql: {} as never,
      ledger: {} as never,
      matching: {} as never,
      bus: null,
      config: { enabled: false, liqIntervalMs: 1000, fundingIntervalMs: null, fundingMarketIds: [], fundingMaxAbsRate: null },
    };
    // @ts-expect-error FuturesJobsDeps has no margin-mode switch
    const withSwitch: FuturesJobsDeps = { ...base, marginModeSwitch: attemptMarginModeSwitch };
    // @ts-expect-error FuturesJobsDeps has no haircut
    const withHaircut: FuturesJobsDeps = { ...base, haircutBps: 1000 };
    expect([withSwitch, withHaircut]).toHaveLength(2);
  });
});

describe('margin-mode switch mill (hermetic)', () => {
  it('switch isolated→cross with open risk and no preview refuses; audit; zero ledger posts', async () => {
    const ledger = new MemoryLedger();
    const audit = memoryMarginModeSwitchAudit();
    const before = ledger.journal().length;
    const check = await attemptMarginModeSwitch(
      {
        from: 'isolated',
        to: 'cross',
        hasOpenRisk: true,
        eligible: true,
        migrationPreviewId: null,
        now: NOW,
        positionId: 'pos-open-risk',
        userId: ALICE,
      },
      audit,
    );
    expect(check).toMatchObject({ ok: false, code: MARGIN_MODE_SWITCH_REQUIRES_PREVIEW });
    expect(checkMarginModeSwitch({ from: 'isolated', to: 'cross', hasOpenRisk: true, eligible: true })).toMatchObject({
      ok: false,
      code: MARGIN_MODE_SWITCH_REQUIRES_PREVIEW,
    });
    const rows = await audit.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'refused',
      code: MARGIN_MODE_SWITCH_REQUIRES_PREVIEW,
      fromMode: 'isolated',
      toMode: 'cross',
      hasOpenRisk: true,
      eligible: true,
      positionId: 'pos-open-risk',
      userId: ALICE,
    });
    expect(ledger.journal()).toHaveLength(before);
    expect(ledger.journal().every((tx) => tx.reason !== 'futures.margin.lock')).toBe(true);
  });

  it('switch without eligible refuses trade.margin_mode_ineligible and still audits', async () => {
    const audit = memoryMarginModeSwitchAudit();
    const check = await attemptMarginModeSwitch(
      {
        from: 'isolated',
        to: 'portfolio',
        hasOpenRisk: false,
        eligible: false,
        migrationPreviewId: 'preview-1',
        now: NOW,
      },
      audit,
    );
    expect(check).toMatchObject({ ok: false, code: MARGIN_MODE_INELIGIBLE });
    const rows = await audit.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'refused', code: MARGIN_MODE_INELIGIBLE, fromMode: 'isolated', toMode: 'portfolio' });
  });

  it('two isolated positions: aggregate read does not report cross / shared IM (PTX-M08-R08)', () => {
    const agg = readIsolatedMarginAggregation([
      { id: 'pos-a', marginMode: 'isolated', initialMargin: '10000' },
      { id: 'pos-b', marginMode: 'isolated', initialMargin: '25000' },
    ]);
    expect(agg).toEqual({
      ok: true,
      book: 'isolated',
      crossBook: false,
      sharedInitialMargin: null,
      positions: [
        { id: 'pos-a', marginMode: 'isolated', initialMargin: '10000' },
        { id: 'pos-b', marginMode: 'isolated', initialMargin: '25000' },
      ],
    });
    expect(JSON.stringify(agg)).not.toMatch(/35000/);
    expect(agg.ok && 'totalInitialMargin' in agg).toBe(false);
    expect(readIsolatedMarginAggregation([{ id: 'pos-x', marginMode: 'cross', initialMargin: '10000' }])).toMatchObject({
      ok: false,
      code: CROSS_MARGIN_UNSUPPORTED,
    });
  });
});

describe('svc-trade margin-mode switch F2 money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    if (!db || !sql) throw new Error('H8a: svc-trade margin-mode-switch PG was not opened');
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    await sql`DROP TABLE IF EXISTS trade.margin_mode_switch_audit`;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES
        (${MARKET_A}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()),
        (${MARKET_B}, 'ETH/USDT-PERP', 'ETH', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'ETH perpetual', now())
    `;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('refused isolated→cross with open risk is SQL-audited; margin_mode not rewritten; zero ledger posts', async () => {
    const inserted = await sql<{ id: string; margin_mode: string }[]>`
        INSERT INTO trade.positions (
          user_id, market_id, side, margin_mode, status,
          size, entry_price, leverage, margin_initial, margin_current, margin_asset, opened_at
        ) VALUES (
          ${ALICE}, ${MARKET_A}, 'long', 'isolated', 'open',
          '1', '50000', 5, '10000', '10000', 'USDT', ${NOW}
        )
        RETURNING id, margin_mode
      `;
    expect(inserted).toHaveLength(1);
    const positionId = inserted[0]!.id;
    const ledger = new MemoryLedger();
    const before = ledger.journal().length;
    const audit = sqlMarginModeSwitchAudit(sql);
    const check = await attemptMarginModeSwitch(
      {
        from: 'isolated',
        to: 'cross',
        hasOpenRisk: true,
        eligible: true,
        migrationPreviewId: null,
        now: NOW,
        positionId,
        userId: ALICE,
      },
      audit,
    );
    expect(check).toMatchObject({ ok: false, code: MARGIN_MODE_SWITCH_REQUIRES_PREVIEW });
    const rows = await audit.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'refused',
      code: MARGIN_MODE_SWITCH_REQUIRES_PREVIEW,
      fromMode: 'isolated',
      toMode: 'cross',
      positionId,
      userId: ALICE,
    });
    const after = await sql<{ id: string; margin_mode: string }[]>`
        SELECT id, margin_mode FROM trade.positions WHERE id = ${positionId}
      `;
    expect(after[0]!.margin_mode).toBe('isolated');
    expect(ledger.journal()).toHaveLength(before);
    expect(ledger.journal().filter((tx) => tx.reason === 'futures.margin.lock')).toHaveLength(0);
  });

  it('two isolated SQL rows do not aggregate as one cross book / shared IM', async () => {
    await sql`
        INSERT INTO trade.positions (
          user_id, market_id, side, margin_mode, status,
          size, entry_price, leverage, margin_initial, margin_current, margin_asset, opened_at
        ) VALUES
          (${ALICE}, ${MARKET_A}, 'long', 'isolated', 'open', '1', '50000', 5, '10000', '10000', 'USDT', ${NOW}),
          (${ALICE}, ${MARKET_B}, 'long', 'isolated', 'open', '2', '3000', 5, '25000', '25000', 'USDT', ${NOW})
      `;
    const rows = await sql<{ id: string; margin_mode: string; margin_initial: string }[]>`
        SELECT id, margin_mode, margin_initial::text AS margin_initial
        FROM trade.positions
        WHERE user_id = ${ALICE} AND status = 'open'
        ORDER BY market_id ASC
      `;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.margin_mode === 'isolated')).toBe(true);
    const agg = readIsolatedMarginAggregation(rows.map((r) => ({ id: r.id, marginMode: r.margin_mode, initialMargin: r.margin_initial })));
    expect(agg.ok).toBe(true);
    if (!agg.ok) return;
    expect(agg.book).toBe('isolated');
    expect(agg.crossBook).toBe(false);
    expect(agg.sharedInitialMargin).toBeNull();
    expect(agg.positions).toHaveLength(2);
    expect(agg.positions.every((p) => p.marginMode === 'isolated')).toBe(true);
    expect(JSON.stringify(agg)).not.toMatch(/35000/);
  });
});

describe('the switch stays a check-then-audit mill on every path: no live host, router or job calls it', () => {
  const SWITCH = ['checkMarginModeSwitch', 'attemptMarginModeSwitch', 'readIsolatedMarginAggregation', 'auditSwitchAttempt'];

  it('owner numbers not invented — no new bps/haircut constants copied into jobs/index', async () => {
    // The mill exports no figure: no number, and nothing named for a haircut or a bps.
    const mill = await import('./margin-mode.js');
    expect(Object.entries(mill).filter(([, value]) => typeof value === 'number' || typeof value === 'bigint')).toEqual([]);
    expect(Object.keys(mill).filter((name) => /haircut|bps/i.test(name))).toEqual([]);
    // The jobs cannot reach the mill at all: futures-jobs.ts loads with margin-mode.ts refused.
    const jobs = await loadsRefusing('futures/futures-jobs.ts', ['futures/margin-mode.ts']);
    expect(jobs.reached).toEqual([]);
    expect(jobs.error).toBeNull();
    expect(jobs.notInForce).toEqual([]);
    // The live boot calls none of the switch's doors, hands the haircut layer nothing but the class it wraps, and
    // writes no haircut into the env.
    const boot = await envReadsDuring(['TRADE_COLLATERAL_HAIRCUT_BPS'], () =>
      bootTrade(
        {},
        {
          spy: {
            'futures/margin-mode.js': SWITCH,
            'futures/position-mode.js': ['withPositionModeOpen'],
            'futures/collateral-haircut.js': ['withCollateralHaircutOpen'],
          },
        },
      ),
    );
    try {
      for (const name of SWITCH) expect(boot.result.calls[name] ?? [], name).toEqual([]);
      expect(boot.result.calls.withCollateralHaircutOpen).toEqual([[boot.result.results.withPositionModeOpen![0]]]);
      expect(boot.writes).toEqual([]);
      // Read only by the haircut mill (the boot harness's own copy of the env and the env loader aside).
      const readers = boot.reads.filter((r) => r.file !== '__tests__/entry.ts' && !r.file.includes('/node_modules/'));
      expect(readers.filter((r) => !r.file.startsWith('futures/collateral-haircut'))).toEqual([]);
      // A switch asked of the running service is the 501, and still nothing but the audit path runs the mill.
      const res = await boot.result.request('/api/v1/positions/margin-mode', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bootHeaders() },
        body: JSON.stringify({ symbol: 'BTC/USDT-PERP', marginMode: 'cross' }),
      });
      expect(res.status).toBe(501);
      // The door's own audit (attemptMarginModeSwitch, when an audit is wired) is the most that ran; nothing aggregated.
      expect((boot.result.calls.attemptMarginModeSwitch ?? []).length).toBeLessThanOrEqual(1);
      expect(boot.result.calls.readIsolatedMarginAggregation ?? []).toEqual([]);
      expect(boot.result.calls.auditSwitchAttempt ?? []).toEqual([]);
    } finally {
      await boot.result.close();
    }
  }, 120_000);

  it('router.ts has no margin-mode recut', async () => {
    // The router cannot reach the mill itself: it loads with margin-mode.ts refused, the three modules that use the
    // mill on their own doors (position-service.ts, matched-orders.ts, private-rest.ts) stood in.
    const fence = await loadsRefusing(
      'router.ts',
      ['futures/margin-mode.ts'],
      ['futures/position-service.ts', 'futures/matched-orders.ts', 'private-rest.ts'],
    );
    expect(fence.reached).toEqual([]);
    expect(fence.error).toBeNull();
    expect(fence.notInForce).toEqual([]);
    expect(tradeRouterPaths().filter((p) => /margin.?mode|isolated.?margin|cross.?margin/i.test(p))).toEqual([]);
  });

  it('POST /positions/margin-mode stays 501 — no live switch product, with or without the audit', async () => {
    for (const marginModeAudit of [undefined, memoryMarginModeSwitchAudit()]) {
      const app = await privateRestDoor(marginModeAudit ? { marginModeAudit } : {});
      for (const payload of [
        { marginMode: 'cross' },
        { marginMode: 'portfolio' },
        { marginMode: 'isolated' },
        { marginMode: 'cash' },
        {},
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/positions/margin-mode',
          headers: doorHeaders(),
          payload: { symbol: 'BTC/USDT-PERP', ...payload },
        });
        expect(res.statusCode, JSON.stringify(payload)).toBe(501);
        expect(res.json(), JSON.stringify(payload)).toMatchObject({ code: 'NotSupported', intafacedCode: 'trade.margin_mode_unsupported' });
      }
      await app.close();
      // With the audit wired every attempt is written as the check answered it, and none is applied.
      if (marginModeAudit) {
        const rows = await marginModeAudit.list();
        expect(rows.map((r) => r.toMode)).toEqual(['cross', 'portfolio', 'isolated', 'cash', null]);
      }
    }
  });

  it('mill attempt is check-then-audit — no ledger post, no margin_mode rewrite', async () => {
    // The mill cannot post: it loads with ledger-client refused at its root and every subpath.
    const fence = await loadsRefusing('futures/margin-mode.ts', [...LEDGER_CLIENT_ENTRIES]);
    expect(fence.reached).toEqual([]);
    expect(fence.error).toBeNull();
    // Every attempt answers exactly the check, then writes one audit row with that answer.
    const audit = memoryMarginModeSwitchAudit();
    const inputs = [
      { from: 'isolated', to: 'isolated', hasOpenRisk: true, eligible: true },
      { from: 'isolated', to: 'cross', hasOpenRisk: true, eligible: true },
      { from: 'isolated', to: 'portfolio', hasOpenRisk: false, eligible: false, migrationPreviewId: 'p1' },
      { from: 'isolated', to: undefined, hasOpenRisk: false, eligible: true },
    ];
    for (const input of inputs) {
      expect(await attemptMarginModeSwitch({ ...input, now: NOW } as never, audit)).toEqual(checkMarginModeSwitch(input as never));
    }
    expect((await audit.list()).map((r) => [r.outcome, r.code])).toEqual(
      inputs.map((input) => {
        const check = checkMarginModeSwitch(input as never);
        return check.ok ? ['admitted', null] : ['refused', check.code];
      }),
    );
    // The only SQL the mill runs is its own audit table: it never updates a position or sets its margin mode.
    const queries: string[] = [];
    const sql = Object.assign(
      (strings: TemplateStringsArray) => {
        queries.push(strings.join('?'));
        return Promise.resolve([]);
      },
      { unsafe: (text: string) => (queries.push(text), Promise.resolve([])), json: (v: unknown) => v },
    );
    await ensureMarginModeSwitchAuditTable(sql as never);
    const sqlAudit = sqlMarginModeSwitchAudit(sql as never);
    for (const input of inputs) await attemptMarginModeSwitch({ ...input, now: NOW } as never, sqlAudit);
    await sqlAudit.list();
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.filter((q) => !/margin_mode_switch_audit/.test(q))).toEqual([]);
    expect(queries.filter((q) => /UPDATE\s+trade\.positions|SET\s+margin_mode/i.test(q))).toEqual([]);
  });

  it('listOpen / presentOpenPositions do not net isolated IM as a cross book, whatever the rows hold', async () => {
    const rows = [
      storedPositionRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', margin_initial: '10000', margin_current: '9000' }),
      storedPositionRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', margin_initial: '25000', margin_current: '25000', side: 'short' }),
      storedPositionRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', margin_initial: '1', margin_current: '1', status: 'closing' }),
    ];
    const { service, feed } = positionsOver(rows);
    for (const fed of [false, true]) {
      if (fed) feed('50000');
      const listed = await service.listOpen(DOOR_USER_ID);
      // One answer per row, each the row's own figures, in the rows' order: nothing is summed across them.
      expect(listed.map((p) => [p.id, p.initialMargin, p.collateral])).toEqual(
        rows.map((r) => [r.id, String(Number(r.margin_initial)), String(Number(r.margin_current))]),
      );
      const wire = presentOpenPositions(listed);
      expect(wire).toEqual(listed.map((p) => ({ ...p, markSource: null })));
      expect(JSON.stringify(wire)).not.toMatch(/sharedInitialMargin|crossBook|35000|35001/);
    }
    expect(presentOpenPositions([])).toEqual([]);
  });
});
