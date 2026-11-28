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
import { describe, expect, it, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import {
  CROSS_MARGIN_UNSUPPORTED,
  MARGIN_MODE_INELIGIBLE,
  MARGIN_MODE_SWITCH_REQUIRES_PREVIEW,
  attemptMarginModeSwitch,
  checkMarginModeSwitch,
  memoryMarginModeSwitchAudit,
  readIsolatedMarginAggregation,
  sqlMarginModeSwitchAudit,
} from './margin-mode.js';
import { refuseArmById } from '../ccxt-capability-matrix.js';
import { presentOpenPositions } from '../private-rest.js';
import { DOOR_USER_ID, doorHeaders, positionsOver, privateRestDoor, storedPositionRow, tradeRouterPaths } from './testing/doors.js';
import type { FuturesJobsDeps } from './futures-jobs.js';
import { HAIRCUT_UNSET } from './haircut-credit.js';
import {
  bootLive,
  codeOf,
  driveTradeRouter,
  envReads,
  liveOpenInput,
  privateRestWithMarginModeArm,
  runFuturesJobsOnce,
  watchModules,
} from './testing/reach.js';

const BOOT_MS = 180_000;
/** Every refusal the margin-mode mill can give. */
const MARGIN_MODE_CODES = /margin_mode|cross_margin|portfolio_margin|cash_margin|unsupported_collateral_class/;

/** Call every function a module exports with a spread of inputs; a refusal is an answer. */
async function driveEveryExport(mod: Record<string, unknown>): Promise<unknown[]> {
  const audit = memoryMarginModeSwitchAudit();
  const fakeSql = Object.assign(() => Promise.resolve([]), { unsafe: () => Promise.resolve([]) });
  const inputs: unknown[] = [
    undefined,
    'isolated',
    'cross',
    'portfolio',
    'cash',
    'staked',
    {},
    { from: 'isolated', to: 'cross', hasOpenRisk: true, eligible: true },
    [{ id: 'p', marginMode: 'isolated', initialMargin: '1' }],
    fakeSql,
  ];
  const out: unknown[] = [];
  for (const [name, value] of Object.entries(mod)) {
    if (typeof value !== 'function') continue;
    for (const input of inputs) {
      try {
        out.push([name, await (value as (...a: unknown[]) => unknown)(input, audit)]);
      } catch (err) {
        out.push([name, String(err)]);
      }
    }
  }
  return out;
}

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

  it('router.ts has no margin-mode recut', async () => {
    // No tRPC procedure switches, previews or aggregates a margin mode: isolated-at-open is the only path.
    expect(tradeRouterPaths().filter((p) => /marginMode|MarginMode|margin_mode|isolatedMargin|crossMargin/.test(p))).toEqual([]);
    // Every procedure, signed in with every scope it checks, is called with the margin-mode mill's exports recorded:
    // none calls the switch check, the attempt or the aggregation, and none answers with a margin-mode refusal.
    const watch = watchModules(['./margin-mode.js']);
    try {
      const drive = await driveTradeRouter();
      expect(drive.paths.length).toBeGreaterThan(100);
      expect(drive.services.length).toBeGreaterThan(0);
      expect(watch.called).toEqual([]);
      expect(drive.codes.filter((c) => MARGIN_MODE_CODES.test(c))).toEqual([]);
      expect(JSON.stringify(drive.answers ?? null)).not.toMatch(/sharedInitialMargin|crossBook|segregated_portfolio/);
    } finally {
      watch.release();
    }
  });

  it('POST /positions/margin-mode stays 501 — no live switch product', async () => {
    const audit = memoryMarginModeSwitchAudit();
    const app = await privateRestDoor({ marginModeAudit: audit });
    // Every destination, named or not, answers the same 501: no mode is switched, isolated included.
    const answers = [];
    for (const marginMode of ['cross', 'portfolio', 'cash', 'isolated', '', undefined]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/positions/margin-mode',
        headers: doorHeaders(),
        payload: { symbol: 'BTC/USDT-PERP', ...(marginMode === undefined ? {} : { marginMode }) },
      });
      answers.push([marginMode, res.statusCode, res.json()]);
    }
    await app.close();
    for (const [mode, status, body] of answers) {
      expect(status, String(mode)).toBe(501);
      expect(body, String(mode)).toMatchObject({ code: 'NotSupported', intafacedCode: 'trade.margin_mode_unsupported' });
    }
    // The door only audits the attempt (from isolated, the mill's own answer): it writes nothing else.
    expect((await audit.list()).map((r) => r.toMode)).toEqual(['cross', 'portfolio', 'cash', 'isolated', null, null]);
    // The published refuse arm says the same.
    expect(refuseArmById('setMarginMode')).toMatchObject({ httpStatus: 501 });
    // The door answers from that arm, and will not start unless the arm is a 501 NotSupported.
    const probeArm = { ...refuseArmById('setMarginMode'), intafacedCode: 'trade.probe_arm' };
    const probed = await privateRestWithMarginModeArm(probeArm);
    expect(probed).not.toBeInstanceOf(Error);
    const door = probed as Awaited<ReturnType<typeof privateRestDoor>>;
    const res = await door.inject({
      method: 'POST',
      url: '/api/v1/positions/margin-mode',
      headers: doorHeaders(),
      payload: { marginMode: 'cross' },
    });
    await door.close();
    expect([res.statusCode, res.json().intafacedCode]).toEqual([501, 'trade.probe_arm']);
    for (const arm of [
      undefined,
      { ...probeArm, httpStatus: 200 },
      { ...probeArm, httpStatus: 400 },
      { ...probeArm, ccxtCode: 'BadRequest' },
    ]) {
      const refused = await privateRestWithMarginModeArm(arm);
      if (!(refused instanceof Error)) await (refused as Awaited<ReturnType<typeof privateRestDoor>>).close();
      expect(refused instanceof Error ? refused.message : 'the door started', JSON.stringify(arm ?? null)).toMatch(
        /setMarginMode must stay 501 NotSupported/,
      );
    }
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
    // On every input, the attempt answers exactly what the check answers, and the one row it audits carries that answer.
    const modes = ['isolated', 'cross', 'portfolio', 'cash', 'bogus', '', undefined];
    let attempts = 0;
    const grid = memoryMarginModeSwitchAudit();
    for (const from of modes)
      for (const to of modes)
        for (const hasOpenRisk of [true, false])
          for (const eligible of [true, false, undefined])
            for (const migrationPreviewId of [null, 'preview-1']) {
              const input = { from, to, hasOpenRisk, eligible, migrationPreviewId };
              const check = checkMarginModeSwitch(input);
              expect(await attemptMarginModeSwitch({ ...input, now: NOW }, grid), JSON.stringify(input)).toEqual(check);
              attempts += 1;
              const rows = await grid.list();
              expect(rows, JSON.stringify(input)).toHaveLength(attempts);
              expect(rows.at(-1), JSON.stringify(input)).toMatchObject({
                outcome: check.ok ? 'admitted' : 'refused',
                code: check.ok ? null : check.code,
                reason: check.ok ? null : check.reason,
              });
            }
    // An audit that fails fails the attempt: a refusal is never silent.
    const broken = { record: async () => Promise.reject(new Error('audit down')), list: async () => [] };
    await expect(attemptMarginModeSwitch({ from: 'isolated', to: 'cross', hasOpenRisk: false, now: NOW }, broken)).rejects.toThrow(
      'audit down',
    );
    // The SQL audit touches only its own table: no statement reads or writes trade.positions or margin_mode.
    const statements: string[] = [];
    const recordingSql = Object.assign(
      (strings: TemplateStringsArray) => {
        statements.push(strings.join('?'));
        return Promise.resolve([]);
      },
      { unsafe: (text: string) => (statements.push(text), Promise.resolve([])) },
    );
    const sqlAudit = sqlMarginModeSwitchAudit(recordingSql as never);
    await attemptMarginModeSwitch(
      { from: 'isolated', to: 'cross', hasOpenRisk: true, eligible: true, now: NOW, positionId: 'p1' },
      sqlAudit,
    );
    await sqlAudit.list();
    expect(statements.length).toBeGreaterThan(0);
    for (const text of statements) {
      expect(text).toMatch(/margin_mode_switch_audit/);
      expect(text).not.toMatch(/trade\.positions|UPDATE|SET\s+margin_mode/i);
    }
    // The mill cannot post at all: loading it, and running every export it has, never loads the ledger client.
    const ledgerLoads: string[] = [];
    vi.resetModules();
    vi.doMock('@intafaced/ledger-client', async (importOriginal) => {
      ledgerLoads.push('@intafaced/ledger-client');
      return importOriginal();
    });
    try {
      const mill = await import('./margin-mode.js');
      await driveEveryExport(mill);
      expect(ledgerLoads).toEqual([]);
    } finally {
      vi.doUnmock('@intafaced/ledger-client');
      vi.resetModules();
    }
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
    // Each row is listed exactly as it is listed alone, on both reads (all markets, one symbol): no row's answer
    // depends on another's, so no total, netting or shared margin can be in any of them.
    const c = storedPositionRow({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', margin_initial: '7', margin_current: '7', side: 'short' });
    const alone = async (row: typeof a, symbol?: string) => {
      const one = positionsOver([row]);
      one.feed('50000');
      return one.service.listOpen(DOOR_USER_ID, symbol);
    };
    for (const symbol of [undefined, 'BTC/USDT-PERP']) {
      const many = positionsOver([a, b, c]);
      many.feed('50000');
      const together = await many.service.listOpen(DOOR_USER_ID, symbol);
      expect(together, String(symbol)).toEqual([...(await alone(a, symbol)), ...(await alone(b, symbol)), ...(await alone(c, symbol))]);
      expect(presentOpenPositions(together)).toEqual([
        ...presentOpenPositions(await alone(a, symbol)),
        ...presentOpenPositions(await alone(b, symbol)),
        ...presentOpenPositions(await alone(c, symbol)),
      ]);
    }
    expect(presentOpenPositions([])).toEqual([]);
  });

  it('owner numbers not invented — no new bps/haircut constants copied into jobs/index', async () => {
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
    // The mill holds no number: no export is a number, no exported value names a bps figure or a haircut, and running
    // every export reads no env at all from margin-mode.ts (it has no owner value of its own to read).
    const mill = await import('./margin-mode.js');
    for (const [name, value] of Object.entries(mill)) {
      expect(typeof value, name).not.toBe('number');
      if (typeof value !== 'function')
        expect(JSON.stringify(value), name).not.toMatch(/\d+\s*bps|haircut\s*[:=]?\s*\d|"\w*(?:bps|haircut)\w*"\s*:\s*\d/i);
    }
    const { answer: outputs, readers } = await envReads(() => driveEveryExport(mill));
    expect(outputs.length).toBeGreaterThan(5);
    expect(JSON.stringify(outputs)).not.toMatch(/\d+\s*bps|haircut\w*"?\s*[:=]\s*\d/i);
    expect([...readers].filter(([, files]) => files.has('futures/margin-mode.ts'))).toEqual([]);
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
    // The jobs, run once with every job on, never load the margin-mode mill, so they cannot switch or aggregate.
    const watch = watchModules(['./margin-mode.js', './funding-tick.js']);
    try {
      const run = await runFuturesJobsOnce();
      expect(run.jobs.length).toBeGreaterThan(1);
      expect(run.queries.length).toBeGreaterThan(0);
      // The recorder does see what the jobs load (the funding tick is theirs).
      expect(watch.loaded).toContain('./funding-tick.js');
      expect(watch.loaded).not.toContain('./margin-mode.js');
    } finally {
      watch.release();
    }
  });

  it('the live entry runs no margin-mode switch and holds no haircut of its own', { timeout: BOOT_MS }, async () => {
    // Booted with the owner's haircut unset and set: the entry never calls the switch, the attempt or the aggregation,
    // and a new open with no haircut named is refused for want of the owner's haircut, never given one by the entry.
    for (const haircut of [undefined, '1000']) {
      const live = await bootLive(
        { TRADE_COLLATERAL_HAIRCUT_BPS: haircut },
        { './futures/margin-mode.js': ['checkMarginModeSwitch', 'attemptMarginModeSwitch', 'readIsolatedMarginAggregation'] },
      );
      try {
        expect(live.booted.calls.checkMarginModeSwitch ?? []).toEqual([]);
        expect(live.booted.calls.attemptMarginModeSwitch ?? []).toEqual([]);
        expect(live.booted.calls.readIsolatedMarginAggregation ?? []).toEqual([]);
        delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
        expect(await codeOf(() => live.positions.open(liveOpenInput({ haircutBps: undefined })))).toBe(HAIRCUT_UNSET);
        expect(live.ledgerCalls).toEqual([]);
        // The owner's haircut is read when the open is asked, from the env, whatever the boot saw.
        process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
        expect(await codeOf(() => live.positions.open(liveOpenInput({ haircutBps: undefined })))).not.toBe(HAIRCUT_UNSET);
        delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
        expect(live.booted.calls.checkMarginModeSwitch ?? []).toEqual([]);
        expect(live.booted.calls.attemptMarginModeSwitch ?? []).toEqual([]);
      } finally {
        await live.close();
      }
    }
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
