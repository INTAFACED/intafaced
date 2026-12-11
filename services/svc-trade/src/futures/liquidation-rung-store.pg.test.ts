import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  formatAmount,
  InsufficientFundsError,
  stampPostAttempts,
  parseAmount as amt,
  type AccountRef,
  type PostRequest,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import { runLiquidationTick, type LiquidationTickDeps } from './liquidation-tick.js';
import { sqlLiquidationPositionLoader } from './position-loaders.js';
import type { RungPlan } from './liquidation-rungs.js';
import { sqlLiquidationAttemptStore, sqlLiquidationRungStore, sqlPositionCloser, sqlPositionReducer } from './tick-stores.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import type { MemoryLedgerBook } from '@intafaced/ledger-client';

type LedgerWithPost = LiquidationTickDeps['ledger'] & Pick<MemoryLedgerBook, 'post' | 'getTxByKey'>;

function firstAttempt<E extends Error>(err: E): E {
  stampPostAttempts(err, 1);
  return err;
}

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
      `H8a: svc-trade liquidation-rung-store is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AT = new Date('2026-08-12T14:00:00.000Z');
const WIDE_POLICY = {
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 500 },
    { uptoDepthBps: 5_000, maintenanceBps: 800 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 1_500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};
const body = (req: PostRequest) => JSON.stringify(req, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
const money = (v: string) => formatAmount(amt(v));


describe('liquidation rungs (Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let userSeq = 0;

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
    userSeq = 0;
    pot.amount = amt('1000000');
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets, trade.liquidation_rungs, trade.liquidation_attempts RESTART IDENTITY CASCADE`;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC Perpetual', now()
      )
    `;
  });

  async function openPosition(size = '10', margin = '100'): Promise<string> {
    const user = `11111111-1111-4111-8111-${String(++userSeq).padStart(12, '0')}`;
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO trade.positions (
        user_id, market_id, side, status, margin_mode, size, entry_price, leverage,
        margin_initial, margin_current, margin_asset, funding_paid
      ) VALUES (${user}, ${MARKET}, 'long', 'open', 'isolated', ${size}, '100', '5', ${margin}, ${margin}, 'USDT', '0')
      RETURNING id
    `;
    return row!.id;
  }
  const readRow = async (id: string) => {
    const [r] = await sql<{ status: string; size: string; margin_current: string }[]>`
      SELECT status, size, margin_current FROM trade.positions WHERE id = ${id}
    `;
    return { status: r!.status, size: money(r!.size), margin: money(r!.margin_current) };
  };
  const rungStates = async (id: string) =>
    (
      await sql<
        { state: string; kind: string }[]
      >`SELECT state, kind FROM trade.liquidation_rungs WHERE position_id = ${id} ORDER BY created_at, rung_id`
    ).map((r) => `${r.kind}:${r.state}`);

  const pot = { amount: amt('1000000') };

  function fixture(opts: { price?: { current: string }; bus?: { published: unknown[] } } = {}) {
    const price = opts.price ?? { current: '93' };
    const posts: PostRequest[] = [];
    const booked = new Map<string, PostRequest>();
    const hooks: { beforePost?: (req: PostRequest) => void | Promise<void> } = {};
    const bus = opts.bus
      ? ({
          async publish(name: string, payload: unknown, o: unknown) {
            opts.bus!.published.push({ name, payload, o });
            return {} as never;
          },
        } as never)
      : null;
    const deps: LiquidationTickDeps = {
      marks: {
        async markPrice() {
          return price.current;
        },
        async quote({ marketId, symbol, at }) {
          return { marketId, symbol, price: amt(price.current), asOf: at, quality: 'mid' };
        },
      },
      positions: sqlLiquidationPositionLoader(sql),
      closer: sqlPositionCloser(sql, bus),
      attempts: sqlLiquidationAttemptStore(sql),
      rungs: sqlLiquidationRungStore(sql),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver({
        async post(req) {
          await hooks.beforePost?.(req);
          const potTake = req.entries
            .filter((e) => e.direction === 'credit' && e.account.kind === 'collateral')
            .reduce((sum, e) => sum + e.amount, 0n);
          const firstTime = !booked.has(req.idempotencyKey);
          if (potTake > 0n && firstTime && potTake > pot.amount) {
            throw firstAttempt(new InsufficientFundsError('user:position-pot', 'USDT', formatAmount(potTake), formatAmount(pot.amount)));
          }
          if (firstTime) pot.amount -= potTake;
          posts.push(req);
          const old = booked.get(req.idempotencyKey);
          if (old && body(old) !== body(req)) {
            throw Object.assign(new Error(`key ${req.idempotencyKey} reused with a different body`), {
              code: 'ledger.idempotency_conflict',
            });
          }
          booked.set(req.idempotencyKey, req);
          return { id: `tx:${req.idempotencyKey}`, idempotencyKey: req.idempotencyKey } as never;
        },
        async balance(ref: AccountRef) {
          return { account: ref, accountId: 'x', amount: ref.kind === 'collateral' ? pot.amount : amt('1000000') };
        },
        async getTxByKey() {
          throw new Error('getTxByKey is not exposed over the internal ledger API — query svc-ledger directly');
        },
      } as Pick<MemoryLedgerBook, 'post' | 'balance'>),
      now: () => AT,
      ladder: {
        depth: {
          async depthNotional() {
            return amt('1114000');
          },
        },
        policy: WIDE_POLICY,
        reducer: sqlPositionReducer(sql),
      },
    };
    const lossKeys = () => [...booked.keys()].filter((k) => k.startsWith('futures.loss:'));
    const marginTaken = () =>
      [...booked.values()]
        .filter((p) => p.reason === 'futures.loss.realized')
        .reduce(
          (sum, p) =>
            sum + p.entries.filter((e) => e.direction === 'credit' && e.account.ownerType === 'user').reduce((s, e) => s + e.amount, 0n),
          0n,
        );
    return { deps, price, posts, booked, hooks, lossKeys, marginTaken };
  }


  it('two ticks racing on one position book exactly one loss and one reduction (20 positions, 2 workers each)', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push(await openPosition());
    const fa = fixture();
    const fb = fixture();
    fb.deps.ledger = fa.deps.ledger;
    const [a, b] = await Promise.all([runLiquidationTick(fa.deps), runLiquidationTick(fb.deps)]);
    expect(a.errored + b.errored).toBe(0);
    expect(fa.lossKeys()).toHaveLength(20);
    for (const id of ids) {
      expect(await rungStates(id)).toEqual(['partial:applied']);
    }
    let rowLoss = 0n;
    for (const id of ids) rowLoss += amt('100') - amt((await readRow(id)).margin);
    expect(fa.marginTaken()).toBe(rowLoss);
    const sizes = new Set<string>();
    for (const id of ids) sizes.add((await readRow(id)).size);
    expect(sizes.size).toBe(1);
  });











  describe('probe L: a short margin release is amended, never left open', () => {
    async function storedClosingRung(id: string) {
      const user_id = (await sql<{ user_id: string }[]>`SELECT user_id FROM trade.positions WHERE id = ${id}`)[0]!.user_id;
      const loss = futuresLossCall({
        lossId: `liq:${id}:rung:r1:loss`,
        positionId: id,
        userId: user_id,
        assetId: 'USDT',
        fromMargin: amt('70'),
        fromInsurance: 0n,
      });
      const release = futuresReleaseCall({ releaseId: 'rung:r1', positionId: id, userId: user_id, assetId: 'USDT', amount: amt('30') });
      const store = sqlLiquidationRungStore(sql);
      const r = await store.begin({
        rungId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        positionId: id,
        liquidationId: `liq:${id}`,
        kind: 'closing',
        fromSize: amt('10'),
        fromMargin: amt('100'),
        plan: {
          calls: [loss, release],
          sizeClosed: amt('10'),
          marginRemaining: 0n,
          marginTaken: amt('70'),
          releaseShort: 0n,
          lossShort: 0n,
          reason: 'ladder_full_close',
          fromInsurance: 0n,
          marginAsset: 'USDT',
        },
      });
      expect(r.status).toBe('created');
    }


    it('crash after the amendment is persisted: the replay posts the amended body byte for byte', async () => {
      const id = await openPosition();
      await storedClosingRung(id);
      pot.amount = amt('95');
      const f = fixture();
      let crash = true;
      const real = (f.deps.ledger as LedgerWithPost).post;
      (f.deps.ledger as LedgerWithPost).post = async (req) => {
        if (crash && req.reason === 'futures.margin.release' && req.entries[0]!.amount === amt('25')) {
          crash = false;
          throw new Error('died right after amending');
        }
        return real(req);
      };
      const t1 = await runLiquidationTick(f.deps);
      expect(t1.items[0]!.outcome).toBe('errored');
      const [stored] = await sql<{ plan: { calls: { recipe: string; input: { amount?: string } }[] } }[]>`
        SELECT plan FROM trade.liquidation_rungs WHERE position_id = ${id}`;
      expect(stored!.plan.calls.find((c) => c.recipe === 'futuresMarginRelease')!.input.amount).toBe('25');
      expect(await rungStates(id)).toEqual(['closing:planned']);

      const t2 = await runLiquidationTick(f.deps);
      expect(t2.items[0]).toMatchObject({ outcome: 'liquidated', releaseShort: { amount: '5' } });
      expect((await readRow(id)).status).toBe('liquidated');
      const release = [...f.booked.values()].find((p) => p.reason === 'futures.margin.release')!;
      expect(release.entries[0]!.amount).toBe(amt('25'));
    });





  });






  it('#12346: a closing rung stored before rungs kept door calls, its loss drawn wholly from insurance, replays and books once', async () => {
    const id = await openPosition();
    pot.amount = 0n;
    const [pos] = await sql<{ user_id: string }[]>`SELECT user_id::text AS user_id FROM trade.positions WHERE id = ${id}`;
    const rungId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const loss = postRecipeRequest(
      futuresLossCall({
        lossId: `liq:${id}:rung:${rungId}:loss`,
        positionId: id,
        userId: pos!.user_id,
        assetId: 'USDT',
        fromMargin: 0n,
        fromInsurance: amt('160'),
      }),
    ).request;
    expect(loss.entries.map((e) => e.account.ownerType)).toEqual(['house', 'house']);
    const stored = {
      recipes: [{ ...loss, entries: loss.entries.map((e) => ({ ...e, amount: e.amount.toString() })) }],
      sizeClosed: amt('10').toString(),
      marginRemaining: '0',
      marginTaken: '0',
      releaseShort: amt('100').toString(),
      lossShort: '0',
      reason: 'ladder_full_close',
      fromInsurance: amt('160').toString(),
      marginAsset: 'USDT',
    };
    await sql`
      INSERT INTO trade.liquidation_rungs (rung_id, position_id, liquidation_id, kind, from_size, from_margin, plan, state)
      VALUES (${rungId}, ${id}, ${`liq:${id}`}, 'closing', '10', '100', ${sql.json(stored as never)}, 'planned')
    `;
    const f = fixture();
    const t = await runLiquidationTick(f.deps);
    expect(t.items[0]).toMatchObject({ outcome: 'liquidated' });
    expect(f.posts.map(body)).toEqual([body(loss)]);
    expect(await runLiquidationTick(f.deps)).toMatchObject({ items: [] });
    expect([...f.booked.keys()]).toEqual([loss.idempotencyKey]);
    expect(await rungStates(id)).toEqual(['closing:applied']);
    expect((await readRow(id)).status).toBe('liquidated');
  });

  describe('the store itself', () => {
    const plan = (): RungPlan => ({
      calls: [],
      sizeClosed: amt('1'),
      marginRemaining: amt('90'),
      marginTaken: amt('10'),
      releaseShort: 0n,
      lossShort: 0n,
      reason: 'ladder_partial',
      fromInsurance: 0n,
      marginAsset: 'USDT',
    });




    it('amounts beyond 2^53 survive the jsonb round trip, door calls included', async () => {
      const id = await openPosition('12345678.123456789012345678', '98765432.123456789012345678');
      const store = sqlLiquidationRungStore(sql);
      const big = 2n ** 53n + 1n;
      const huge = 123456789012345678901234567890n;
      const p: RungPlan = {
        calls: [
          futuresLossCall({
            lossId: 'liq:x:rung:r:loss',
            positionId: id,
            userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
            assetId: 'USDT',
            fromMargin: big,
            fromInsurance: huge,
          }),
        ],
        sizeClosed: huge,
        marginRemaining: big,
        marginTaken: huge,
        releaseShort: 0n,
        lossShort: 0n,
        reason: 'ladder_partial',
        fromInsurance: huge,
        marginAsset: 'USDT',
      };
      const created = await store.begin({
        rungId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        positionId: id,
        liquidationId: `liq:${id}`,
        kind: 'partial',
        fromSize: amt('12345678.123456789012345678'),
        fromMargin: amt('98765432.123456789012345678'),
        plan: p,
      });
      expect(created.status).toBe('created');
      const live = await store.findLive(id);
      expect(live!.plan).toEqual(p);
      expect(live!.fromSize).toBe(amt('12345678.123456789012345678'));
      expect(live!.fromMargin).toBe(amt('98765432.123456789012345678'));
    });

  });
});
