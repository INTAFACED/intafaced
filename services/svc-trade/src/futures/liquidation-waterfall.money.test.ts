/**
 * CARD B8 money proof — liquidation waterfall refuses unset ADL.
 *
 * Hitch: insurance underfunded (full-close and ladder bankrupt) calls
 * runAdlLastResort with owner policy or null. Unset maxReduceBps stays
 * trade.adl_unconfigured; reducer never runs; no socialized-loss recipe.
 * Empty EngineDepth never seizes. planLiquidation fromInsurance > 0 still
 * goes through checkInsuranceBound.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip. MemoryLedger is enough for the
 * bound (balance read); createTestDatabase hosts trade.adl_action_disclosures
 * so the refuse path is proven not to write.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import {
  InsufficientFundsError,
  parseAmount as amt,
  type AccountRef,
  type Amount,
  type Balance,
  type PostRequest,
} from '@intafaced/ledger-client';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import {
  ADL_UNCONFIGURED,
  memoryAdlDisclosureEventStore,
  runAdlLastResort,
  sqlAdlDisclosureEventStore,
  type AdlOwnerPolicy,
} from './adl-last-resort.js';
import { memoryAdlDisclosureStore } from './adl-disclosure.js';
import { tradeRouterPaths } from './testing/doors.js';
import type { FuturesJobsDeps } from './futures-jobs.js';
import { depthNotionalSourceFromDepth } from './mark-from-depth.js';
import { planLiquidation } from './liquidation-planner.js';
import { DEFAULT_FUTURES_LADDER_POLICY, deepFullCloseLadder } from './ladder-policy.test-harness.js';
import {
  memoryLiquidationAttemptStore,
  runLiquidationTick,
  type LiquidationPositionRow,
  type QuotedMarkSource,
} from './liquidation-tick.js';
import { memoryLiquidationRungStore, type RungRowBook } from './liquidation-rungs.js';

/**
 * Each call the tick makes to the insurance bound and to the ADL gate, in order. Both still run as written; the log is
 * how a test sees which path reached the gate, and that the bound refused first.
 */
const gateLog = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('./insurance-bound.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./insurance-bound.js')>();
  return {
    ...actual,
    checkInsuranceBound: async (...args: Parameters<typeof actual.checkInsuranceBound>) => {
      const answer = await actual.checkInsuranceBound(...args);
      gateLog.calls.push(answer.ok ? 'bound:ok' : 'bound:refused');
      return answer;
    },
  };
});
vi.mock('./liquidation-adl-gate.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./liquidation-adl-gate.js')>();
  return {
    ...actual,
    parkUnderfundedWithAdl: (...args: Parameters<typeof actual.parkUnderfundedWithAdl>) => {
      gateLog.calls.push('adl');
      return actual.parkUnderfundedWithAdl(...args);
    },
  };
});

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
      `H8a: svc-trade liquidation-waterfall is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const USER = '11111111-1111-4111-8111-111111111111';
const AT = new Date('2026-09-02T20:00:00.000Z');

function underwaterLong(): LiquidationPositionRow {
  // entry 100, size 1, margin 10 → mark 80: uPnL=-20, equity=-10, fromInsurance 10
  return {
    positionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: USER,
    side: 'long',
    size: amt('1'),
    entryPrice: amt('100'),
    margin: amt('10'),
    marginAsset: 'USDT',
    marketId: 'm1',
    symbol: 'BTC/USDT-PERP',
  };
}

function recordingLedger(opts?: { insuranceAvailable?: Amount }) {
  const posts: PostRequest[] = [];
  const insuranceAvailable = opts?.insuranceAvailable ?? amt('1000000');
  return {
    posts,
    ledger: {
      async post(req: PostRequest) {
        posts.push(req);
        return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
      },
      async balance(ref: AccountRef): Promise<Balance> {
        const amount = ref.ownerType === 'house' && ref.ownerId === 'insurance-fund' ? insuranceAvailable : 0n;
        return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount };
      },
    },
  };
}

function quotedAt(price: string): QuotedMarkSource {
  return {
    async markPrice() {
      return price;
    },
    async quote({ marketId, symbol, at }) {
      return { marketId, symbol, price: amt(price), asOf: at, quality: 'mid' };
    },
  };
}

describe('liquidation waterfall hitch (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });

  it('adl-last-resort.ts does not default maxReduceBps', async () => {
    // A policy with no maxReduceBps (or an invalid one) is unconfigured: the mill supplies no default.
    for (const policy of [{}, { maxReduceBps: 0 }, { maxReduceBps: -1 }, { maxReduceBps: 10_001 }]) {
      const reduces: string[] = [];
      const outcome = await runAdlLastResort({
        bankrupt: { positionId: underwaterLong().positionId, userId: USER, marketId: 'm1', side: 'long', uncoveredShortfall: amt('10') },
        candidates: [{ positionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', userId: USER, marketId: 'm1', side: 'short', size: amt('1') }],
        disclosureAcks: memoryAdlDisclosureStore(),
        reducer: {
          async reduce(input) {
            reduces.push(input.positionId);
            return { sizeClosed: input.sizeClosed };
          },
        },
        policy: policy as AdlOwnerPolicy,
        events: memoryAdlDisclosureEventStore(),
        at: AT,
        newEventId: () => {
          throw new Error('no ADL event without an owner policy');
        },
      });
      expect(outcome, JSON.stringify(policy)).toMatchObject({ action: 'refused', code: ADL_UNCONFIGURED });
      expect(reduces).toEqual([]);
    }
  });

  it('router.ts has no liquidation recut', () => {
    expect(tradeRouterPaths().filter((path) => /liquidationTick|runLiquidation|liquidationPlan|\badl|Adl|lastResort/.test(path))).toEqual(
      [],
    );
  });

  it('live jobs omit ADL policy and do not copy test ladder bps', () => {
    // What the live jobs hand the tick (no adl, the passed ladder or none) is asserted in
    // futures-jobs-tick-wiring.test.ts, and end to end from the booted entry in futures-host-liquidation.boot.test.ts
    // ("carries no ADL policy ..." and "the tick’s ladder is the owner’s published policy, or none"); the jobs' deps
    // have no slot to carry either.
    const base: FuturesJobsDeps = {
      sql: {} as never,
      ledger: {} as never,
      matching: {} as never,
      bus: null,
      config: { enabled: false, liqIntervalMs: 1000, fundingIntervalMs: null, fundingMarketIds: [], fundingMaxAbsRate: null },
    };
    // @ts-expect-error FuturesJobsDeps has no `adl`: the live jobs cannot carry an ADL policy.
    const withAdl: FuturesJobsDeps = { ...base, adl: { policy: { maxReduceBps: 10_000 } } };
    // @ts-expect-error FuturesJobsDeps has no `maxReduceBps`.
    const withBps: FuturesJobsDeps = { ...base, maxReduceBps: 10_000 };
    expect(withAdl.ladderPolicy).toBeUndefined();
    expect(withBps.ladderPolicy).toBeUndefined();
  });

  it('tick insurance-underfunded path calls the ADL gate (ladder only — no flatten fallback)', async () => {
    const run = async (insuranceAvailable: Amount) => {
      const { ledger, posts } = recordingLedger({ insuranceAvailable });
      const closed: string[] = [];
      const result = await runLiquidationTick({
        marks: quotedAt('80'),
        positions: { listOpen: async () => [underwaterLong()] },
        closer: {
          async markLiquidated(id: string) {
            closed.push(id);
          },
        },
        attempts: memoryLiquidationAttemptStore(),
        acceptedMarks: memoryAcceptedMarkStore(),
        ledger,
        now: () => AT,
        adl: {
          policy: null,
          reducer: {
            reduce: async () => {
              throw new Error('reducer must stay idle');
            },
          },
        },
        ladder: deepFullCloseLadder(),
      });
      return { result, posts, closed };
    };
    // Insurance short of what is owed: the insurance bound refuses first, then the ADL gate answers
    // (adl_unconfigured), and nothing is flattened, posted or closed.
    const short = await run(amt('9'));
    expect(short.result.items[0]).toMatchObject({ outcome: 'skipped_insurance_underfunded', reason: ADL_UNCONFIGURED });
    expect(short.posts).toEqual([]);
    expect(short.closed).toEqual([]);
    // Insurance that covers it: the bound passes and the ADL gate is never reached.
    const covered = await run(amt('1000000'));
    expect(covered.result.items[0]!.outcome).not.toBe('skipped_insurance_underfunded');
    expect(covered.result.items[0]!.reason).not.toBe(ADL_UNCONFIGURED);
    // The replay park, and which paths reach the gate at all, are driven in "the ADL gate is reached only where ..." below.
  });

  it('the ADL gate is reached only where insurance cannot cover a closing loss: at decision and on replay, after the bound', async () => {
    const adl = {
      policy: null,
      reducer: {
        reduce: async () => {
          throw new Error('reducer must stay idle');
        },
      },
    };
    const decide = async (insuranceAvailable: Amount, row: LiquidationPositionRow) => {
      gateLog.calls.length = 0;
      const { ledger, posts } = recordingLedger({ insuranceAvailable });
      const result = await runLiquidationTick({
        marks: quotedAt('80'),
        positions: { listOpen: async () => [row] },
        closer: { async markLiquidated() {} },
        attempts: memoryLiquidationAttemptStore(),
        acceptedMarks: memoryAcceptedMarkStore(),
        ledger,
        now: () => AT,
        adl,
        ladder: deepFullCloseLadder(),
      });
      return { item: result.items[0]!, posts, calls: [...gateLog.calls] };
    };
    // Decision time, fund short: the bound refuses, then (and only then) the gate answers; nothing posts.
    const short = await decide(amt('9'), underwaterLong());
    expect(short.item).toMatchObject({ outcome: 'skipped_insurance_underfunded', reason: ADL_UNCONFIGURED });
    expect(short.calls).toEqual(['bound:refused', 'adl']);
    expect(short.posts).toEqual([]);
    // Fund covers it: the bound passes and the gate is never reached.
    const covered = await decide(amt('1000000'), underwaterLong());
    expect(covered.calls).toContain('bound:ok');
    expect(covered.calls).not.toContain('adl');

    // Replay: a stored rung whose insurance leg the ledger refuses because the fund is short.
    const replay = async (kind: 'closing' | 'partial') => {
      gateLog.calls.length = 0;
      const row = { ...underwaterLong(), size: amt('10'), margin: amt('100'), status: 'open' as 'open' | 'liquidated' };
      const book: RungRowBook = {
        read: (id) => (id === row.positionId ? { status: row.status, size: row.size, margin: row.margin } : null),
        reduce: (_id, closed, margin) => {
          row.size -= closed;
          row.margin = margin;
        },
        close: () => {
          row.status = 'liquidated';
        },
      };
      const rungs = memoryLiquidationRungStore(book);
      const pot: AccountRef = {
        ownerType: 'user',
        ownerId: USER,
        assetId: 'USDT',
        kind: 'collateral',
        purpose: `position:${row.positionId}`,
      } as AccountRef;
      const insurance: AccountRef = { ownerType: 'house', ownerId: 'insurance-fund', assetId: 'USDT', kind: 'available' } as AccountRef;
      const fees: AccountRef = { ownerType: 'house', ownerId: 'fees:trade', assetId: 'USDT', kind: 'available' } as AccountRef;
      const begun = await rungs.begin({
        rungId: 'r1',
        positionId: row.positionId,
        liquidationId: `liq:${row.positionId}`,
        kind,
        fromSize: amt('10'),
        fromMargin: amt('100'),
        plan: {
          recipes: [
            {
              idempotencyKey: `futures.loss:liq:${row.positionId}:rung:r1:loss`,
              module: 'trade',
              reason: 'futures.loss.realized',
              meta: { fromMargin: amt('20').toString(), fromInsurance: amt('5').toString() },
              entries: [
                { account: pot, direction: 'credit', amount: amt('20') },
                { account: insurance, direction: 'credit', amount: amt('5') },
                { account: fees, direction: 'debit', amount: amt('25') },
              ],
            },
          ],
          sizeClosed: kind === 'partial' ? amt('2') : amt('10'),
          marginRemaining: kind === 'partial' ? amt('80') : 0n,
          marginTaken: amt('20'),
          releaseShort: 0n,
          lossShort: 0n,
          reason: kind === 'partial' ? 'ladder_partial' : 'ladder_full_close',
          fromInsurance: amt('5'),
          marginAsset: 'USDT',
        },
      });
      expect(begun.status).toBe('created');
      const posts: PostRequest[] = [];
      const result = await runLiquidationTick({
        marks: quotedAt('93'),
        positions: { listOpen: async () => (row.status === 'open' ? [{ ...underwaterLong(), size: row.size, margin: row.margin }] : []) },
        closer: {
          async markLiquidated() {
            throw new Error('the rung path closes the row inside apply');
          },
        },
        attempts: memoryLiquidationAttemptStore(),
        rungs,
        acceptedMarks: memoryAcceptedMarkStore(),
        ledger: {
          async post(req: PostRequest) {
            if (req.entries.some((e) => e.direction === 'credit' && e.account.ownerId === 'insurance-fund' && e.amount > 0n)) {
              throw new InsufficientFundsError('house:insurance-fund', 'USDT', '5', '0');
            }
            posts.push(req);
            return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
          },
          async balance(ref: AccountRef): Promise<Balance> {
            const amount = ref.ownerType === 'house' && ref.ownerId === 'insurance-fund' ? 0n : amt('1000000');
            return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount };
          },
        },
        now: () => AT,
        adl,
        ladder: deepFullCloseLadder(),
      });
      return { item: result.items[0]!, posts, calls: [...gateLog.calls] };
    };
    // A closing rung: insurance is the only cover, so the replay parks through the gate after the bound refuses.
    const closing = await replay('closing');
    expect(closing.item).toMatchObject({ outcome: 'errored', reason: 'trade.liquidation_insurance_underfunded_on_replay' });
    expect(closing.calls).toEqual(['bound:refused', 'adl']);
    expect(closing.posts).toEqual([]);
    // A partial rung re-amends to the pot leg and never goes to ADL.
    const partial = await replay('partial');
    expect(partial.item.reason).not.toBe('trade.liquidation_insurance_underfunded_on_replay');
    expect(partial.calls).toContain('bound:refused');
    expect(partial.calls).not.toContain('adl');
  });

  it('underfunded insurance + omitted/null ADL policy → adl_unconfigured, reducer idle, zero posts', async () => {
    const { ledger, posts } = recordingLedger({ insuranceAvailable: 0n });
    const reduces: string[] = [];
    const result = await runLiquidationTick({
      marks: quotedAt('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated() {
          throw new Error('must not close when insurance is underfunded');
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger,
      now: () => AT,
      adl: {
        policy: null,
        reducer: {
          async reduce(input) {
            reduces.push(input.positionId);
          },
        },
      },
      ladder: deepFullCloseLadder(),
    });
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_insurance_underfunded');
    expect(result.items[0]!.reason).toBe(ADL_UNCONFIGURED);
    expect(posts).toHaveLength(0);
    expect(reduces).toEqual([]);
  });

  it('empty EngineDepth → skipped_no_depth (never seizes)', async () => {
    const { ledger, posts } = recordingLedger({ insuranceAvailable: 0n });
    const reduced: string[] = [];
    const result = await runLiquidationTick({
      marks: quotedAt('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated() {
          throw new Error('must not close without book depth');
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger,
      now: () => AT,
      ladder: {
        depth: depthNotionalSourceFromDepth(async () => ({ bids: [], asks: [], sequence: 1 })),
        reducer: {
          async reduce(id) {
            reduced.push(id);
          },
        },
        // Test harness only — live jobs omit ladderPolicy (skipped_d3_unset).
        policy: DEFAULT_FUTURES_LADDER_POLICY,
      },
    });
    expect(result.items[0]!.outcome).toBe('skipped_no_depth');
    expect(posts).toHaveLength(0);
    expect(reduced).toEqual([]);
  });
});

describe('liquidation waterfall B8 money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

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

  it('underfunded insurance + adl policy null → adl_unconfigured, reducer not called, zero posts, no disclosure rows', async () => {
    const { ledger, posts } = recordingLedger({ insuranceAvailable: 0n });
    const row = underwaterLong();
    const plan = planLiquidation({ liquidationId: 'liq-b8', position: row, markPrice: '80' });
    expect(plan.liquidate).toBe(true);
    if (!plan.liquidate) throw new Error('expected liquidate');
    expect(plan.fromInsurance).toBeGreaterThan(0n);

    const reduces: string[] = [];
    const events = sqlAdlDisclosureEventStore(sql);
    const result = await runLiquidationTick({
      marks: quotedAt('80'),
      positions: {
        async listOpen() {
          return [row];
        },
      },
      closer: {
        async markLiquidated() {
          throw new Error('must not close when insurance is underfunded');
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger,
      now: () => AT,
      adl: {
        policy: null,
        events,
        reducer: {
          async reduce(input) {
            reduces.push(input.positionId);
          },
        },
      },
      ladder: deepFullCloseLadder(),
    });

    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_insurance_underfunded');
    expect(result.items[0]!.reason).toBe(ADL_UNCONFIGURED);
    expect(result.items[0]!.summary).toMatch(/refusing rather than overdrawing/);
    expect(posts).toHaveLength(0);
    expect(reduces).toEqual([]);
    const rows = await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM trade.adl_action_disclosures`;
    expect(rows[0]!.n).toBe('0');
  });

  it('empty EngineDepth → skipped_no_depth (never seizes)', async () => {
    const { ledger, posts } = recordingLedger({ insuranceAvailable: 0n });
    const reduced: string[] = [];
    const result = await runLiquidationTick({
      marks: quotedAt('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated() {
          throw new Error('must not close without book depth');
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger,
      now: () => AT,
      ladder: {
        depth: depthNotionalSourceFromDepth(async () => ({ bids: [], asks: [], sequence: 1 })),
        reducer: {
          async reduce(id) {
            reduced.push(id);
          },
        },
        // Test harness only — live jobs omit ladderPolicy (skipped_d3_unset).
        policy: DEFAULT_FUTURES_LADDER_POLICY,
      },
    });
    expect(result.items[0]!.outcome).toBe('skipped_no_depth');
    expect(posts).toHaveLength(0);
    expect(reduced).toEqual([]);
  });
});

// Kept source pins: index.ts boots at import, so what it wires cannot be called from a test yet.
// Each pin below stays until an importable host assembly holds the same property by behaviour.
describe('kept source pins', () => {
  it('live jobs omit ADL policy and do not copy test ladder bps (kept source pin)', () => {
    const jobs = readFileSync(join(here, 'futures-jobs.ts'), 'utf8');
    const index = readFileSync(join(here, '..', 'index.ts'), 'utf8');
    expect(jobs).not.toMatch(/WIDE_POLICY/);
    expect(jobs).not.toMatch(/maxReduceBps\s*:/);
    expect(jobs).not.toMatch(/startFuturesJobs[\s\S]{0,400}adl:/);
    expect(index).not.toMatch(/WIDE_POLICY/);
    expect(index).not.toMatch(/maxReduceBps/);
    expect(index).not.toMatch(/startFuturesJobs\([\s\S]{0,1500}adl:/);
  });

  it('adl-last-resort.ts does not default maxReduceBps (kept source pin)', () => {
    const src = readFileSync(join(here, 'adl-last-resort.ts'), 'utf8');
    expect(src).not.toMatch(/maxReduceBps\s*=/);
  });

  it('router.ts has no liquidation recut (kept source pin)', () => {
    const routerSrc = readFileSync(join(here, '..', 'router.ts'), 'utf8');
    expect(routerSrc).not.toMatch(/runLiquidationTick/);
    expect(routerSrc).not.toMatch(/liquidation-tick/);
    expect(routerSrc).not.toMatch(/liquidation-planner/);
    expect(routerSrc).not.toMatch(/adl-last-resort/);
  });

  it('tick insurance-underfunded path calls the ADL gate (ladder only — no flatten fallback) (kept source pin)', () => {
    const tick = readFileSync(join(here, 'liquidation-tick.ts'), 'utf8');
    expect(tick).toMatch(/parkUnderfundedWithAdl/);
    const first = tick.indexOf('parkUnderfundedWithAdl');
    const second = tick.indexOf('parkUnderfundedWithAdl', first + 1);
    const third = tick.indexOf('parkUnderfundedWithAdl', second + 1);
    const fourth = tick.indexOf('parkUnderfundedWithAdl', third + 1);
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    // import + the decision-time park + the replay park (a stored rung whose insurance leg the ledger refuses).
    expect(third).toBeGreaterThan(second);
    expect(fourth).toBe(-1);
    expect(tick).toMatch(/checkInsuranceBound/);
    const bound = tick.indexOf('checkInsuranceBound({');
    const park = tick.indexOf('parkUnderfundedWithAdl({');
    expect(bound).toBeGreaterThan(-1);
    expect(park).toBeGreaterThan(bound);
  });
});
