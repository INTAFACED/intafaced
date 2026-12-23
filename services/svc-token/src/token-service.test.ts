import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  railBoundary,
  tokenStakeAccount,
  userAvailable,
  type AccountRef,
} from '@intafaced/ledger-client';
import type { StakeTier } from './economics/staking.js';
import { TokenService, assertStakesListLimit } from './token-service.js';
import { recordingSql } from './sql-recorder.testkit.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

// Puts a stake's pot in the book the way the rows that are still there were booked; no recipe does that any more.
async function bookPot(ledger: MemoryLedger, userId: string, stakeId: string, amount: string, assetId = 'IFC') {
  const move = (step: string, from: AccountRef, to: AccountRef) =>
    ledger.post({
      idempotencyKey: `${step}:${stakeId}`,
      module: 'token',
      reason: step,
      entries: [
        { account: from, direction: 'credit', amount: amt(amount) },
        { account: to, direction: 'debit', amount: amt(amount) },
      ],
    });
  const available = userAvailable(userId, assetId);
  await move('test.fund', railBoundary('test', assetId), available);
  await move('token.stake', available, tokenStakeAccount(userId, assetId, stakeId));
}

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
      `H8a: svc-token money is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-token money (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });

  it('compares balances as scaled bigint — never parseFloat / Number()', async () => {
    const testSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(testSrc).not.toMatch(/\bparseFloat\s*\(/);

    const pastSafe = '9007199254740993';
    const justSafe = '9007199254740992';
    expect(amt(pastSafe) > amt(justSafe)).toBe(true);
    expect(Number(pastSafe)).toBe(Number(justSafe));

    const USER = '11111111-1111-4111-8111-111111111111';
    const huge = `${pastSafe}.000000000000000001`;
    const pots: Record<string, string> = {
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': huge,
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': '0.000000000000000001',
    };
    const ledger = new MemoryLedger();
    for (const [stakeId, amount] of Object.entries(pots)) await bookPot(ledger, USER, stakeId, amount);
    const { sql: recorder } = recordingSql((q) =>
      q.text.includes('FROM token.stakes') ? Object.entries(pots).map(([id, amount]) => ({ id, amount })) : [],
    );
    const token = new TokenService(recorder, ledger, { assetId: 'IFC' });
    expect(formatAmount(await token.stakeOf(USER))).toBe(`${pastSafe}.000000000000000002`);

    const { sql: drifted } = recordingSql((q) =>
      q.text.includes('FROM token.stakes')
        ? [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', amount: `${pastSafe}.000000000000000002` }]
        : [],
    );
    const drift = new TokenService(drifted, ledger, { assetId: 'IFC' });
    await expect(drift.stakeOf(USER)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
  });
});

describe('svc-token money PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let token: TokenService;

  const options = { assetId: 'IFC', feeScheduleTtlMs: 0 };

  async function openStake(userId: string, amount: string, tier: StakeTier = 'flex', status: 'active' | 'closed' = 'active') {
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, started_at, unlocks_at, status)
      VALUES (${id}, ${userId}, ${amount}::numeric, ${tier}, 10000, now(), ${tier === 'flex' ? null : '2099-01-01T00:00:00Z'}, ${status})
    `;
    if (status === 'active') await bookPot(ledger, userId, id, amount);
    return id;
  }

  const stakedOf = async (userId: string) => {
    const all = await ledger.balances('user', userId);
    const total = all.filter((b) => b.account.kind === 'stake' && b.account.assetId === 'IFC').reduce((acc, b) => acc + b.amount, 0n);
    return formatAmount(total);
  };

  async function publishFeeSchedule(schedule: unknown = { basis: 'staked', tiers: [{ minStake: '0', discountBps: 0 }] }) {
    await sql`
      UPDATE token.token_params
         SET fee_discount_schedule = ${sql.json(schedule as never)}
       WHERE id = true
    `;
  }

  async function restoreFeeSchedule(schedule: unknown) {
    if (schedule == null) {
      await sql`UPDATE token.token_params SET fee_discount_schedule = NULL WHERE id = true`;
      return;
    }
    await sql`UPDATE token.token_params SET fee_discount_schedule = ${sql.json(schedule as never)} WHERE id = true`;
  }

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'token', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    await sql`TRUNCATE token.stakes RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    token = new TokenService(sql, ledger, options);
  });

  it('every published token parameter may be blank, and none starts with a made-up value', async () => {
    const columns = await sql<Array<{ is_nullable: string; column_default: string | null }>>`
      SELECT is_nullable, column_default
        FROM information_schema.columns
       WHERE table_schema = 'token' AND table_name = 'token_params'
         AND column_name IN ('total_supply', 'emission_curve', 'halving_interval', 'fee_discount_schedule', 'buyback_bps', 'burn_split_bps')
    `;
    expect(columns).toHaveLength(6);
    expect(columns.every((column) => column.is_nullable === 'YES' && column.column_default === null)).toBe(true);
  });

  describe('staking', () => {
    // Catches: a stake read in IFC although the service is set to another asset.
    it('reads the stake in the asset the service is set to', async () => {
      const id = crypto.randomUUID();
      await sql`
        INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, status)
        VALUES (${id}, ${USER_A}, 10, 'flex', 10000, 'active')
      `;
      await bookPot(ledger, USER_A, id, '10', 'USDT');
      expect(formatAmount(await new TokenService(sql, ledger, { ...options, assetId: 'USDT' }).stakeOf(USER_A))).toBe('10');
      await expect(token.stakeOf(USER_A)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
    });

    // Catches: a stake row nobody funded counting as a stake, because its status was left out of the insert.
    it('a row inserted without a status is pending, and gives its owner no stake', async () => {
      await sql`INSERT INTO token.stakes (user_id, amount, tier, multiplier_bps) VALUES (${USER_A}, 1000, 'flex', 10000)`;
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes`;
      expect(rows.map((r) => r.status)).toEqual(['pending']);
      expect(await token.stakeOf(USER_A)).toBe(0n);
    });

    it('sums active stakes and ignores closed ones', async () => {
      await openStake(USER_A, '1000');
      await openStake(USER_A, '2500', 'flex', 'closed');

      expect(formatAmount(await token.stakeOf(USER_A))).toBe('1000');
    });

    it("listStakes returns only the caller's active stakes by default", async () => {
      const a1 = await openStake(USER_A, '1000', 'flex', 'closed');
      const a2 = await openStake(USER_A, '2000', 'm3');
      await openStake(USER_B, '5000');

      const active = await token.listStakes(USER_A, 'active', 50);
      expect(active).toHaveLength(1);
      expect(active[0]?.id).toBe(a2);
      expect(formatAmount(active[0]!.amount)).toBe('2000');

      const all = await token.listStakes(USER_A, 'all', 50);
      expect(all.map((s) => s.id).sort()).toEqual([a1, a2].sort());

      const closed = await token.listStakes(USER_A, 'closed', 50);
      expect(closed).toHaveLength(1);
      expect(closed[0]?.id).toBe(a1);
    });

    it('refuses listStakes without limit — never invents 50', async () => {
      await expect(token.listStakes(USER_A)).rejects.toMatchObject({ code: 'token.stakes_list_limit_unset' });
      await expect(token.listStakes(USER_A, 'active')).rejects.toMatchObject({
        code: 'token.stakes_list_limit_unset',
      });
      await expect(token.listStakes(USER_A, 'all')).rejects.toMatchObject({ code: 'token.stakes_list_limit_unset' });
      expect(assertStakesListLimit(50)).toBe(50);
      expect(await token.listStakes(USER_A, 'active', 50)).toEqual([]);
    });
  });

  describe('fee discount — token_params is the authority', () => {
    const readSchedule = async () =>
      (await sql<Array<{ fee_discount_schedule: unknown }>>`SELECT fee_discount_schedule FROM token.token_params WHERE id = true`)[0]!
        .fee_discount_schedule;

    it('refuses access when the fee schedule is blank — no invented discount', async () => {
      await openStake(USER_A, '10000');

      await expect(token.accessOf(USER_A)).rejects.toMatchObject({
        code: 'token.params_unset',
        config: 'token_params.fee_discount_schedule',
      });
    });

    it('follows a governance edit to the row without a redeploy (§4.3 fee_param)', async () => {
      const original = await readSchedule();
      try {
        await sql`
          UPDATE token.token_params
             SET fee_discount_schedule = ${sql.json({
               basis: 'staked',
               tiers: [
                 { minStake: '0', discountBps: 0 },
                 { minStake: '10000', discountBps: 4_200 },
               ],
             } as never)}
           WHERE id = true
        `;

        await openStake(USER_A, '10000');

        const fresh = new TokenService(sql, ledger, options);
        expect((await fresh.accessOf(USER_A)).feeDiscountBps).toBe(4_200);
      } finally {
        await restoreFeeSchedule(original);
      }
    });

    it('publishes the owner ladder over the version it names, and the next discount read charges it', async () => {
      const original = await readSchedule();
      try {
        await restoreFeeSchedule(null);
        const cached = new TokenService(sql, ledger, { ...options, feeScheduleTtlMs: 60_000 });
        await publishFeeSchedule();
        await openStake(USER_A, '10000');
        expect((await cached.accessOf(USER_A)).feeDiscountBps).toBe(0);

        const before = await cached.feeDiscountScheduleRow();
        expect(before.version).toMatch(/^sha256:/);
        const ladder = {
          basis: 'staked',
          tiers: [
            { minStake: '0', discountBps: 0 },
            { minStake: '5000.0', discountBps: 1_500 },
          ],
        };
        const published = await cached.publishFeeDiscountSchedule({ schedule: ladder, expectedVersion: before.version });
        expect(published.previousVersion).toBe(before.version);
        expect(published.schedule.tiers[1]).toEqual({ minStake: '5000', discountBps: 1_500 });
        expect(await readSchedule()).toEqual(published.schedule);
        expect(await cached.feeDiscountScheduleRow()).toEqual({ schedule: published.schedule, version: published.version });
        expect((await cached.accessOf(USER_A)).feeDiscountBps).toBe(1_500);
      } finally {
        await restoreFeeSchedule(original);
      }
    });

    it('refuses a publish over a version that is no longer stored, and writes nothing', async () => {
      const original = await readSchedule();
      try {
        await restoreFeeSchedule(null);
        expect(await token.feeDiscountScheduleRow()).toEqual({ schedule: null, version: 'unset' });
        const first = await token.publishFeeDiscountSchedule({
          schedule: { basis: 'staked', tiers: [{ minStake: '0', discountBps: 100 }] },
          expectedVersion: 'unset',
        });
        await expect(
          token.publishFeeDiscountSchedule({
            schedule: { basis: 'staked', tiers: [{ minStake: '0', discountBps: 900 }] },
            expectedVersion: 'unset',
          }),
        ).rejects.toMatchObject({ code: 'token.fee_discount_stale' });
        expect((await token.feeDiscountScheduleRow()).version).toBe(first.version);
        expect(await readSchedule()).toEqual(first.schedule);
      } finally {
        await restoreFeeSchedule(original);
      }
    });

    it('refuses a ladder the door does not accept before it reads or writes the row', async () => {
      const original = await readSchedule();
      try {
        await restoreFeeSchedule(null);
        await expect(
          token.publishFeeDiscountSchedule({
            schedule: {
              basis: 'staked',
              tiers: [
                { minStake: '0', discountBps: 2_000 },
                { minStake: '1000', discountBps: 1_000 },
              ],
            },
            expectedVersion: 'unset',
          }),
        ).rejects.toMatchObject({ code: 'token.fee_discount_invalid' });
        expect(await readSchedule()).toBeNull();
        await sql`UPDATE token.token_params SET fee_discount_schedule = '{"basis":"balance","tiers":[]}'::jsonb WHERE id = true`;
        const row = await token.feeDiscountScheduleRow();
        expect(row.schedule).toEqual({ basis: 'balance', tiers: [] });
        const replaced = await token.publishFeeDiscountSchedule({
          schedule: { basis: 'staked', tiers: [{ minStake: '0', discountBps: 0 }] },
          expectedVersion: row.version,
        });
        expect(replaced.previousVersion).toBe(row.version);
      } finally {
        await restoreFeeSchedule(original);
      }
    });

    it('refuses to serve a discount at all when the row is unreadable', async () => {
      const original = await readSchedule();
      try {
        await sql`UPDATE token.token_params SET fee_discount_schedule = '{"basis":"balance","tiers":[]}'::jsonb WHERE id = true`;
        const fresh = new TokenService(sql, ledger, options);
        await expect(fresh.accessOf(USER_A)).rejects.toMatchObject({ code: 'token.params_invalid' });
      } finally {
        await restoreFeeSchedule(original);
      }
    });
  });

  describe('a deployment whose token_params row is missing', () => {
    let saved: Array<Record<string, unknown>>;

    beforeEach(async () => {
      saved = await sql<Array<Record<string, unknown>>>`SELECT * FROM token.token_params WHERE id = true`;
      await sql`DELETE FROM token.token_params WHERE id = true`;
    });

    afterEach(async () => {
      await sql`DELETE FROM token.token_params WHERE id = true`;
      if (saved[0]) await sql`INSERT INTO token.token_params ${sql(saved[0] as never)}`;
    });

    const dbToken = () => new TokenService(sql, ledger, options);

    it('refuses to price a fee discount rather than falling back to the compiled schedule', async () => {
      await expect(dbToken().feeDiscountSchedule()).rejects.toMatchObject({ code: 'token.params_missing' });
    });
  });

  describe('doctrine §0.6 — no balance outside the ledger', () => {
    it('every stake in the table is backed by ledger value', async () => {
      await openStake(USER_A, '4000', 'm12');
      await openStake(USER_A, '1000');
      await openStake(USER_B, '5000', 'm3');

      const fromTable = formatAmount((await token.stakeOf(USER_A)) + (await token.stakeOf(USER_B)));
      const fromLedger = formatAmount(amt(await stakedOf(USER_A)) + amt(await stakedOf(USER_B)));

      expect(fromTable).toBe(fromLedger);
      expect(fromTable).toBe('10000');
    });

    it('sum of active stakes equals ledger stake accounts (drift refuses the property)', async () => {
      await openStake(USER_A, '2000', 'flex', 'closed');
      await openStake(USER_A, '3000', 'm3');
      await openStake(USER_B, '3000');

      const activeRows = await sql<Array<{ amount: string }>>`
        SELECT amount FROM token.stakes WHERE status = 'active' ORDER BY id
      `;
      const fromTable = activeRows.reduce((acc, r) => acc + amt(r.amount), 0n);
      const fromStakeOf = (await token.stakeOf(USER_A)) + (await token.stakeOf(USER_B));
      const fromLedger = amt(await stakedOf(USER_A)) + amt(await stakedOf(USER_B));

      expect(formatAmount(fromTable)).toBe(formatAmount(fromStakeOf));
      expect(formatAmount(fromTable)).toBe(formatAmount(fromLedger));
      expect(formatAmount(fromTable)).toBe('6000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses stakeOf/accessOf when the table disagrees with the ledger pot', async () => {
      const stakeId = await openStake(USER_A, '1000');
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('1000');
      await publishFeeSchedule();
      const agreed = await token.accessOf(USER_A);
      expect(formatAmount(agreed.staked)).toBe('1000');

      await sql`UPDATE token.stakes SET amount = ${'10000'}::numeric WHERE id = ${stakeId}`;

      await expect(token.stakeOf(USER_A)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
      await expect(token.accessOf(USER_A)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
      expect(await stakedOf(USER_A)).toBe('1000');
    });

    it('accessOf.staked matches stakeOf for the same user (hot path vs tRPC)', async () => {
      await openStake(USER_A, '2500');
      await openStake(USER_A, '1500', 'm12');
      await publishFeeSchedule();

      const stakeOf = await token.stakeOf(USER_A);
      const access = await token.accessOf(USER_A);
      expect(access.staked).toBe(stakeOf);
      expect(formatAmount(access.staked)).toBe('4000');
    });
  });
});
