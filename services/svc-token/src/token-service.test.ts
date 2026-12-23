import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { trace } from '@opentelemetry/api';
import { MemoryEventBus } from '@intafaced/events';
import {
  MemoryLedger,
  InsufficientFundsError,
  stampPostAttempts,
  formatAmount,
  parseAmount as amt,
  recipes,
  userAvailable,
} from '@intafaced/ledger-client';
import { tokenLedgerOver } from './ledger-client.js';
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
    for (const [stakeId, amount] of Object.entries(pots)) {
      await ledger.post(
        recipes.deposit({ userId: USER, assetId: 'IFC', amount: amt(amount), rail: 'test', railRef: `${stakeId}:${amount}` }),
      );
      await ledger.post(recipes.stake({ stakeId, userId: USER, assetId: 'IFC', amount: amt(amount), tier: 'flex' }));
    }
    const { sql: recorder } = recordingSql((q) =>
      q.text.includes('FROM token.stakes') ? Object.entries(pots).map(([id, amount]) => ({ id, amount })) : [],
    );
    const token = new TokenService(recorder, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), { assetId: 'IFC' });
    expect(formatAmount(await token.stakeOf(USER))).toBe(`${pastSafe}.000000000000000002`);

    const { sql: drifted } = recordingSql((q) =>
      q.text.includes('FROM token.stakes')
        ? [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', amount: `${pastSafe}.000000000000000002` }]
        : [],
    );
    const drift = new TokenService(drifted, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), { assetId: 'IFC' });
    await expect(drift.stakeOf(USER)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
  });
});

describe('svc-token money PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let token: TokenService;

  const options = { assetId: 'IFC', feeScheduleTtlMs: 0 };

  async function fund(userId: string, amount: string) {
    await ledger.post(
      recipes.deposit({ userId, assetId: 'IFC', amount: amt(amount), rail: 'test', railRef: `${userId}:${amount}:${Math.random()}` }),
    );
  }

  const balanceOf = async (userId: string) => formatAmount((await ledger.balance(userAvailable(userId, 'IFC'))).amount);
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
    bus = new MemoryEventBus('svc-token');
    token = new TokenService(sql, tokenLedgerOver(ledger), bus, options);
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
    it('moves value into the ledger stake account and records the stake', async () => {
      await fund(USER_A, '10000');
      const stake = await token.stake({
        userId: USER_A,
        amount: amt('4000'),
        tier: 'm12',
        stakeId: crypto.randomUUID(),
      });

      expect(await balanceOf(USER_A)).toBe('6000');
      expect(await stakedOf(USER_A)).toBe('4000');

      const rows = await sql<Array<{ id: string; status: string; tier: string }>>`SELECT id, status, tier FROM token.stakes`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: stake.id, status: 'active', tier: 'm12' });
    });

    // Catches: a stake booked in IFC although the service is set to another asset. Only the minting tests, which left
    // with #16684, ran the service on another asset.
    it('books the stake in the asset the service is set to', async () => {
      const other = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, assetId: 'USDT' });
      await ledger.post(recipes.deposit({ userId: USER_A, assetId: 'USDT', amount: amt('10'), rail: 'test', railRef: 'other-asset' }));
      await other.stake({ userId: USER_A, amount: amt('10'), tier: 'flex', stakeId: crypto.randomUUID() });

      const staked = (await ledger.balances('user', USER_A)).filter((b) => b.account.kind === 'stake');
      expect(staked.map((b) => [b.account.assetId, formatAmount(b.amount)])).toEqual([['USDT', '10']]);
    });

    // Catches: a stake row nobody funded counting as a stake, because its status was left out of the insert.
    it('a row inserted without a status is pending, and gives its owner no stake', async () => {
      await sql`INSERT INTO token.stakes (user_id, amount, tier, multiplier_bps) VALUES (${USER_A}, 1000, 'flex', 10000)`;
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes`;
      expect(rows.map((r) => r.status)).toEqual(['pending']);
      expect(await token.stakeOf(USER_A)).toBe(0n);
    });

    it('omit/blank stakeId refuses token.stake_id_required and posts nothing', async () => {
      await fund(USER_A, '1000');
      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: '' })).rejects.toMatchObject({
        code: 'token.stake_id_required',
      });
      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex' } as never)).rejects.toMatchObject({
        code: 'token.stake_id_required',
      });
      const rows = await sql`SELECT id FROM token.stakes`;
      expect(rows).toHaveLength(0);
      expect(await stakedOf(USER_A)).toBe('0');
      expect(await balanceOf(USER_A)).toBe('1000');
    });

    it('refuses to stake more than the user holds', async () => {
      await fund(USER_A, '100');
      await expect(token.stake({ userId: USER_A, amount: amt('101'), tier: 'flex', stakeId: crypto.randomUUID() })).rejects.toThrow();

      const rows = await sql`SELECT id FROM token.stakes`;
      expect(rows).toHaveLength(0);
    });

    it('L3-2 activates a pending claim after ledger funds it (retry-safe)', async () => {
      await fund(USER_A, '5000');
      const stakeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId });
      expect(stake.status).toBe('active');
      const again = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId });
      expect(again.id).toBe(stakeId);
      expect(await stakedOf(USER_A)).toBe('1000');
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes WHERE id = ${stakeId}`;
      expect(rows[0]?.status).toBe('active');
    });

    it('M-02 recovers a stake that crashed after ledger post and before activate', async () => {
      await fund(USER_A, '5000');
      const stakeId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      await sql`
        INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, started_at, unlocks_at, status)
        VALUES (
          ${stakeId}, ${USER_A}, ${'1000'}::numeric, 'flex', 10000,
          now(), null, 'pending'
        )
      `;
      await ledger.post(
        recipes.stake({
          stakeId,
          userId: USER_A,
          assetId: 'IFC',
          amount: amt('1000'),
          tier: 'flex',
        }),
      );

      expect(formatAmount(await token.stakeOf(USER_A))).toBe('0');
      expect(await stakedOf(USER_A)).toBe('1000');
      expect(await balanceOf(USER_A)).toBe('4000');

      const recovered = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId });
      expect(recovered.status).toBe('active');
      expect(recovered.id).toBe(stakeId);
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('1000');
      expect(await balanceOf(USER_A)).toBe('4000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('keeps the pending claim when a retried stake post is refused for funds after an earlier attempt booked it', async () => {
      await fund(USER_A, '1000');
      const stakeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (tx) => {
        if (tx.reason !== 'token.stake') return realPost(tx);
        await realPost(tx);
        const refused = new InsufficientFundsError('synthetic-account', 'IFC', '1000', '0');
        stampPostAttempts(refused, 2);
        throw refused;
      };

      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId })).rejects.toThrow(/Insufficient/);

      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes WHERE id = ${stakeId}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('pending');
      expect(await stakedOf(USER_A)).toBe('1000');
      ledger.post = realPost;
      const recovered = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId });
      expect(recovered.status).toBe('active');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('keeps a pending claim an earlier call left when this re-post is refused for funds, since that call may still land', async () => {
      await fund(USER_A, '500');
      const stakeId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
      await sql`
        INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, started_at, unlocks_at, status)
        VALUES (${stakeId}, ${USER_A}, ${'1000'}::numeric, 'flex', 10000, now(), null, 'pending')
      `;

      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId })).rejects.toThrow(/Insufficient/);

      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes WHERE id = ${stakeId}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('pending');
    });

    it('keeps the pending claim when ledger post fails after applying (no post-without-claim)', async () => {
      await fund(USER_A, '5000');
      const stakeId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      const realPost = ledger.post.bind(ledger);
      let stakePosts = 0;
      ledger.post = async (tx) => {
        const result = await realPost(tx);
        const isStake = typeof tx === 'object' && tx !== null && 'reason' in tx && (tx as { reason?: string }).reason === 'token.stake';
        if (isStake) {
          stakePosts += 1;
          if (stakePosts === 1) {
            throw new Error('simulated network flake after ledger apply');
          }
        }
        return result;
      };

      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId })).rejects.toThrow(/network flake/);

      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes WHERE id = ${stakeId}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('pending');
      expect(await stakedOf(USER_A)).toBe('1000');
      expect(await balanceOf(USER_A)).toBe('4000');
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('0');

      const recovered = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId });
      expect(recovered.status).toBe('active');
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('1000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('does not report active when the claim row vanished after the ledger post', async () => {
      await fund(USER_A, '5000');
      const stakeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (tx) => {
        const result = await realPost(tx);
        const isStake = typeof tx === 'object' && tx !== null && 'reason' in tx && (tx as { reason?: string }).reason === 'token.stake';
        if (isStake) {
          await sql`DELETE FROM token.stakes WHERE id = ${stakeId}`;
        }
        return result;
      };

      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId })).rejects.toMatchObject({
        code: 'token.stake_claim_missing',
      });
      expect(await stakedOf(USER_A)).toBe('1000');
      const rows = await sql`SELECT id FROM token.stakes WHERE id = ${stakeId}`;
      expect(rows).toHaveLength(0);
    });

    it('M-01 refuses stakeId reuse with a different amount or user', async () => {
      await fund(USER_A, '5000');
      await fund(USER_B, '5000');
      const stakeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId });

      await expect(token.stake({ userId: USER_A, amount: amt('2000'), tier: 'flex', stakeId })).rejects.toMatchObject({
        code: 'token.stake_conflict',
      });
      await expect(token.stake({ userId: USER_B, amount: amt('1000'), tier: 'flex', stakeId })).rejects.toMatchObject({
        code: 'token.stake_conflict',
      });
      expect(await stakedOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_B)).toBe('0');
    });

    it('never records a stake the ledger did not fund', async () => {
      await fund(USER_A, '50');
      await expect(token.stake({ userId: USER_A, amount: amt('999'), tier: 'm3', stakeId: crypto.randomUUID() })).rejects.toThrow();

      const staked = await token.stakeOf(USER_A);
      expect(formatAmount(staked)).toBe('0');
      expect(await stakedOf(USER_A)).toBe('0');
    });

    it('emits stakeCreated', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'm3', stakeId: crypto.randomUUID() });
      const emitted = bus.emitted('stakeCreated');
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.payload).toMatchObject({ stakeId: stake.id, amount: '1000', tier: 'm3' });
    });

    it('sums active stakes and ignores closed ones', async () => {
      await fund(USER_A, '10000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const second = await token.stake({ userId: USER_A, amount: amt('2500'), tier: 'flex', stakeId: crypto.randomUUID() });

      expect(formatAmount(await token.stakeOf(USER_A))).toBe('3500');

      await token.unstake(second.id);
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('1000');
    });

    it("listStakes returns only the caller's active stakes by default", async () => {
      await fund(USER_A, '5000');
      await fund(USER_B, '5000');
      const a1 = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const a2 = await token.stake({ userId: USER_A, amount: amt('2000'), tier: 'm3', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('5000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.unstake(a1.id);

      const active = await token.listStakes(USER_A, 'active', 50);
      expect(active).toHaveLength(1);
      expect(active[0]?.id).toBe(a2.id);
      expect(formatAmount(active[0]!.amount)).toBe('2000');

      const all = await token.listStakes(USER_A, 'all', 50);
      expect(all.map((s) => s.id).sort()).toEqual([a1.id, a2.id].sort());

      const closed = await token.listStakes(USER_A, 'closed', 50);
      expect(closed).toHaveLength(1);
      expect(closed[0]?.id).toBe(a1.id);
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

    it('getStake returns null for unknown ids and returns active stakes', async () => {
      expect(await token.getStake('44444444-4444-4444-8444-444444444444')).toBeNull();

      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const got = await token.getStake(stake.id);
      expect(got?.userId).toBe(USER_A);
      expect(formatAmount(got!.amount)).toBe('1000');
    });
  });

  describe('unstaking and lock enforcement', () => {
    it('returns the principal for an unlocked flex stake', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      await token.unstake(stake.id);

      expect(await balanceOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('0');
    });

    it('refuses to unstake a locked stake, and moves no value', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'm12', stakeId: crypto.randomUUID() });

      await expect(token.unstake(stake.id)).rejects.toMatchObject({ code: 'token.stake_locked' });

      expect(await balanceOf(USER_A)).toBe('0');
      expect(await stakedOf(USER_A)).toBe('1000');
    });

    it('allows the unstake once the lock has elapsed', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'm3', stakeId: crypto.randomUUID() });

      const afterLock = new Date('2099-01-01T00:00:00.000Z');
      await token.unstake(stake.id, afterLock);

      expect(await balanceOf(USER_A)).toBe('1000');
    });

    it('refuses to unstake twice — the principal is returned exactly once', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      await token.unstake(stake.id);
      await expect(token.unstake(stake.id)).rejects.toMatchObject({ code: 'token.stake_closed' });

      expect(await balanceOf(USER_A)).toBe('1000');
    });

    it('survives concurrent unstake attempts without double-paying', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          token
            .unstake(stake.id)
            .then(() => 'ok' as const)
            .catch(() => 'rejected' as const),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      expect(await balanceOf(USER_A)).toBe('1000');
    });

    it('M-04 recovers an unstake that crashed after claim and before ledger post', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await sql`UPDATE token.stakes SET status = 'unstaking' WHERE id = ${stake.id} AND status = 'active'`;

      expect(formatAmount(await token.stakeOf(USER_A))).toBe('0');
      expect(await stakedOf(USER_A)).toBe('1000');
      expect(await balanceOf(USER_A)).toBe('0');

      const closed = await token.unstake(stake.id);
      expect(closed.status).toBe('closed');
      expect(await balanceOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('0');
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('0');

      await expect(token.unstake(stake.id)).rejects.toMatchObject({ code: 'token.stake_closed' });
      expect(await balanceOf(USER_A)).toBe('1000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('recovers an unstake whose ledger post committed but its acknowledgement was lost', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const realPost = ledger.post.bind(ledger);
      let loseAck = true;
      ledger.post = async (request) => {
        const result = await realPost(request);
        if (request.reason === 'token.unstake' && loseAck) {
          loseAck = false;
          throw new Error('simulated socket close after unstake commit');
        }
        return result;
      };

      await expect(token.unstake(stake.id)).rejects.toThrow(/socket close after unstake commit/);
      expect(await sql`SELECT status FROM token.stakes WHERE id = ${stake.id}`).toMatchObject([{ status: 'unstaking' }]);
      expect(await balanceOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('0');

      ledger.post = realPost;
      const recovered = await token.unstake(stake.id);
      expect(recovered.status).toBe('closed');
      expect(await balanceOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('recovers an unstake after the ledger reply and before the close write', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      let failClose = true;
      const closeFailingSql = new Proxy(sql, {
        apply(target, thisArg, args) {
          const template = args[0];
          const statement = Array.isArray(template) ? template.join(' ') : '';
          if (failClose && statement.includes('UPDATE token.stakes') && statement.includes("SET status = 'closed'")) {
            failClose = false;
            throw new Error('simulated process failure before stake close');
          }
          return Reflect.apply(target, thisArg, args);
        },
        get(target, property) {
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const recoveringToken = new TokenService(closeFailingSql, tokenLedgerOver(ledger), bus, options);

      await expect(recoveringToken.unstake(stake.id)).rejects.toThrow(/process failure before stake close/);
      expect(await sql`SELECT status FROM token.stakes WHERE id = ${stake.id}`).toMatchObject([{ status: 'unstaking' }]);
      expect(await balanceOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('0');

      const recovered = await recoveringToken.unstake(stake.id);
      expect(recovered.status).toBe('closed');
      expect(await balanceOf(USER_A)).toBe('1000');
      expect(await stakedOf(USER_A)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses an active stake whose ledger pot differs before claiming unstaking', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await sql`UPDATE token.stakes SET amount = ${'2000'}::numeric WHERE id = ${stake.id}`;

      await expect(token.unstake(stake.id)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
      expect(await sql`SELECT status FROM token.stakes WHERE id = ${stake.id}`).toMatchObject([{ status: 'active' }]);
      expect(await balanceOf(USER_A)).toBe('0');
      expect(await stakedOf(USER_A)).toBe('1000');
    });

    it('rejects an unknown stake', async () => {
      await expect(token.unstake('44444444-4444-4444-8444-444444444444')).rejects.toMatchObject({
        code: 'token.stake_not_found',
      });
    });

    it('refuses to unstake a pending (unfunded) claim and moves no value', async () => {
      const stakeId = '55555555-5555-4555-8555-555555555555';
      await sql`
        INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, started_at, unlocks_at, status)
        VALUES (
          ${stakeId}, ${USER_A}, ${'1000'}::numeric, 'flex', 10000,
          now(), null, 'pending'
        )
      `;

      await expect(token.unstake(stakeId)).rejects.toMatchObject({ code: 'token.stake_locked' });

      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes WHERE id = ${stakeId}`;
      expect(rows[0]?.status).toBe('pending');
      expect(await balanceOf(USER_A)).toBe('0');
      expect(await stakedOf(USER_A)).toBe('0');
    });
  });

  describe('fee discount — token_params is the authority', () => {
    const readSchedule = async () =>
      (await sql<Array<{ fee_discount_schedule: unknown }>>`SELECT fee_discount_schedule FROM token.token_params WHERE id = true`)[0]!
        .fee_discount_schedule;

    it('refuses access when the fee schedule is blank — no invented discount', async () => {
      await fund(USER_A, '10000');
      await token.stake({ userId: USER_A, amount: amt('10000'), tier: 'flex', stakeId: crypto.randomUUID() });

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

        await fund(USER_A, '10000');
        await token.stake({ userId: USER_A, amount: amt('10000'), tier: 'flex', stakeId: crypto.randomUUID() });

        const fresh = new TokenService(sql, tokenLedgerOver(ledger), bus, options);
        expect((await fresh.accessOf(USER_A)).feeDiscountBps).toBe(4_200);
      } finally {
        await restoreFeeSchedule(original);
      }
    });

    it('publishes the owner ladder over the version it names, and the next discount read charges it', async () => {
      const original = await readSchedule();
      try {
        await restoreFeeSchedule(null);
        const cached = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, feeScheduleTtlMs: 60_000 });
        await publishFeeSchedule();
        await fund(USER_A, '10000');
        await token.stake({ userId: USER_A, amount: amt('10000'), tier: 'flex', stakeId: crypto.randomUUID() });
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
        const fresh = new TokenService(sql, tokenLedgerOver(ledger), bus, options);
        await expect(fresh.accessOf(USER_A)).rejects.toMatchObject({ code: 'token.params_invalid' });
      } finally {
        await restoreFeeSchedule(original);
      }
    });
  });

  describe('money-path tracing', () => {
    const spans: Array<{ name: string; attributes: Record<string, unknown> }> = [];

    const span = {
      setAttribute(k: string, v: unknown) {
        spans[spans.length - 1]!.attributes[k] = v;
        return span;
      },
      setAttributes() {
        return span;
      },
      setStatus() {
        return span;
      },
      recordException() {
        return span;
      },
      addEvent() {
        return span;
      },
      updateName() {
        return span;
      },
      isRecording() {
        return true;
      },
      spanContext() {
        return { traceId: '0'.repeat(32), spanId: '0'.repeat(16), traceFlags: 1 };
      },
      end() {},
    };

    const tracer = {
      startActiveSpan(name: string, ...rest: unknown[]) {
        const fn = rest.find((r) => typeof r === 'function') as (s: unknown) => unknown;
        spans.push({ name, attributes: {} });
        return fn(span);
      },
      startSpan(name: string) {
        spans.push({ name, attributes: {} });
        return span;
      },
    };

    trace.setGlobalTracerProvider({ getTracer: () => tracer } as never);

    beforeEach(() => {
      spans.length = 0;
    });

    afterAll(() => {
      trace.disable();
    });

    it('traces a stake as a money path, with its amount, and keeps a refusal on the span', async () => {
      await expect(token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() })).rejects.toBeInstanceOf(
        InsufficientFundsError,
      );

      const staked = spans.filter((s) => s.name === 'token.stake');
      expect(staked, `no token.stake span — saw ${spans.map((s) => s.name).join(', ')}`).toHaveLength(1);
      expect(staked[0]!.attributes['intafaced.money_path']).toBe(true);
      expect(staked[0]!.attributes['intafaced.operation']).toBe('stake');
      expect(staked[0]!.attributes['intafaced.amount']).toBe('1000');
      expect(staked[0]!.attributes['intafaced.error_code']).toBe('ledger.insufficient_funds');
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

    const dbToken = () => new TokenService(sql, tokenLedgerOver(ledger), bus, options);

    it('refuses to price a fee discount rather than falling back to the compiled schedule', async () => {
      await expect(dbToken().feeDiscountSchedule()).rejects.toMatchObject({ code: 'token.params_missing' });
    });
  });

  describe('doctrine §0.6 — no balance outside the ledger', () => {
    it('every stake in the table is backed by ledger value', async () => {
      await fund(USER_A, '10000');
      await fund(USER_B, '5000');
      await token.stake({ userId: USER_A, amount: amt('4000'), tier: 'm12', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('5000'), tier: 'm3', stakeId: crypto.randomUUID() });

      const fromTable = formatAmount((await token.stakeOf(USER_A)) + (await token.stakeOf(USER_B)));
      const fromLedger = formatAmount(amt(await stakedOf(USER_A)) + amt(await stakedOf(USER_B)));

      expect(fromTable).toBe(fromLedger);
      expect(fromTable).toBe('10000');
    });

    it('sum of active stakes equals ledger stake accounts (drift refuses the property)', async () => {
      await fund(USER_A, '8000');
      await fund(USER_B, '3000');
      const a1 = await token.stake({ userId: USER_A, amount: amt('2000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_A, amount: amt('3000'), tier: 'm3', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('3000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.unstake(a1.id);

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
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('1000');
      await publishFeeSchedule();
      const agreed = await token.accessOf(USER_A);
      expect(formatAmount(agreed.staked)).toBe('1000');

      await sql`UPDATE token.stakes SET amount = ${'10000'}::numeric WHERE id = ${stake.id}`;

      await expect(token.stakeOf(USER_A)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
      await expect(token.accessOf(USER_A)).rejects.toMatchObject({ code: 'token.stake_ledger_mismatch' });
      expect(await stakedOf(USER_A)).toBe('1000');
    });

    it('accessOf.staked matches stakeOf for the same user (hot path vs tRPC)', async () => {
      await fund(USER_A, '7500');
      await token.stake({ userId: USER_A, amount: amt('2500'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_A, amount: amt('1500'), tier: 'm12', stakeId: crypto.randomUUID() });
      await publishFeeSchedule();

      const stakeOf = await token.stakeOf(USER_A);
      const access = await token.accessOf(USER_A);
      expect(access.staked).toBe(stakeOf);
      expect(formatAmount(access.staked)).toBe('4000');
    });
  });
});
