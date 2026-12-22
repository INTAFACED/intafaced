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
  LedgerError,
  InsufficientFundsError,
  stampPostAttempts,
  formatAmount,
  parseAmount as amt,
  recipes,
  burnAccount,
  houseFees,
  rewardsEngine,
  userAvailable,
  type MemoryLedgerBook,
  type LedgerTx,
} from '@intafaced/ledger-client';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient, tokenLedgerOver } from './ledger-client.js';
import { TokenService, TokenError, foldTally, assertProposalListLimit, assertStakesListLimit } from './token-service.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { recordingSql } from './sql-recorder.testkit.js';
import { TEST_VOTE_SIGNATURE, testVoteSignatures } from './vote-signature.testkit.js';

async function bookAtDoor(ledger: MemoryLedger, init: RequestInit | undefined): Promise<LedgerTx> {
  return ledger.post(postRecipeRequest(JSON.parse(String(init?.body))).request);
}

function doorReceipt(tx: LedgerTx) {
  return {
    txId: tx.id,
    idempotencyKey: tx.idempotencyKey,
    module: tx.module,
    reason: tx.reason,
    hash: tx.hash,
    postedAt: tx.postedAt.toISOString(),
    entries: tx.entries.map((e) => ({ ...e, amount: formatAmount(e.amount), balanceAfter: formatAmount(e.balanceAfter) })),
  };
}

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';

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
    const token = new TokenService(recorder, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), {
      assetId: 'IFC',
      emission: DEFAULT_EMISSION_PARAMS,
      buyback: DEFAULT_BUYBACK_PARAMS,
      loadParamsFromDb: false,
    });
    expect(formatAmount(await token.stakeOf(USER))).toBe(`${pastSafe}.000000000000000002`);

    const { sql: drifted } = recordingSql((q) =>
      q.text.includes('FROM token.stakes')
        ? [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', amount: `${pastSafe}.000000000000000002` }]
        : [],
    );
    const drift = new TokenService(drifted, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), {
      assetId: 'IFC',
      emission: DEFAULT_EMISSION_PARAMS,
      buyback: DEFAULT_BUYBACK_PARAMS,
      loadParamsFromDb: false,
    });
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

  const options = {
    assetId: 'IFC',
    emission: DEFAULT_EMISSION_PARAMS,
    buyback: DEFAULT_BUYBACK_PARAMS,
    loadParamsFromDb: false,
    feeScheduleTtlMs: 0,
    emissionEpochMs: 0,
    governanceQuorumBps: 1000,
    governanceThresholdBps: 5000,
    voteRule: 'power:0',
    voteSignatures: testVoteSignatures(),
  };

  async function fund(userId: string, amount: string) {
    await ledger.post(
      recipes.deposit({ userId, assetId: 'IFC', amount: amt(amount), rail: 'test', railRef: `${userId}:${amount}:${Math.random()}` }),
    );
  }

  async function accrueFees(module: string, amount: string) {
    const payer = '99999999-9999-4999-8999-999999999999';
    await fund(payer, amount);
    await ledger.post(
      recipes.feeCharge({
        chargeId: `${module}:${Math.random()}`,
        userId: payer,
        module,
        mode: 'asset',
        assetId: 'IFC',
        amount: amt(amount),
      }),
    );
  }

  const balanceOf = async (userId: string) => formatAmount((await ledger.balance(userAvailable(userId, 'IFC'))).amount);
  const stakedOf = async (userId: string) => {
    const all = await ledger.balances('user', userId);
    const total = all.filter((b) => b.account.kind === 'stake' && b.account.assetId === 'IFC').reduce((acc, b) => acc + b.amount, 0n);
    return formatAmount(total);
  };
  const engineIfC = async () => (await ledger.balance(rewardsEngine('IFC'))).amount;
  const burnIfC = async () => (await ledger.balance(burnAccount('IFC'))).amount;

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

  async function seedBuybackRun(input: {
    runId: string;
    window: { from: Date; to: Date };
    tokensBought?: string;
    toBurn?: string;
    toRewards?: string;
    status?: 'pending' | 'settled';
    ageSeconds?: number;
    lastPostAgeSeconds?: number;
  }) {
    const tokensBought = input.tokensBought ?? '1000';
    const toBurn = input.toBurn ?? '600';
    const toRewards = input.toRewards ?? '400';
    const ageSeconds = input.ageSeconds ?? 3600;
    const lastPostAgeSeconds = input.lastPostAgeSeconds ?? ageSeconds;
    await sql`
      INSERT INTO token.buyback_runs (
        id, revenue_window_from, revenue_window_to, revenue_total,
        tokens_bought, tokens_burned, tokens_to_rewards, status, executed_at, created_at, last_post_at
      ) VALUES (
        ${input.runId}, ${input.window.from}, ${input.window.to}, ${sql.json({ IFC: '1000' } as never)},
        ${tokensBought}::numeric, ${toBurn}::numeric, ${toRewards}::numeric,
        ${input.status ?? 'settled'}, now(),
        now() - make_interval(secs => ${ageSeconds}),
        now() - make_interval(secs => ${lastPostAgeSeconds})
      )
    `;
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
    await sql`TRUNCATE token.governance_votes, token.proposals, token.stakes, token.buyback_runs, token.emission_epochs, token.yield_payouts, token.yield_windows RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-token');
    token = new TokenService(sql, tokenLedgerOver(ledger), bus, options);
  });

  it('0009 preserves existing token parameters while relaxing old column constraints', async () => {
    const rollback = new Error('rollback migration fixture');
    let observed: Array<{ column_name: string; is_nullable: string; column_default: string | null }> = [];
    let saved:
      | { total_supply: string; buyback_bps: string; burn_split_bps: string; emission_curve: unknown; fee_discount_schedule: unknown }
      | undefined;

    await expect(
      sql.begin(async (tx) => {
        await tx`
          UPDATE token.token_params
             SET total_supply = '987654321.125'::numeric,
                 emission_curve = ${tx.json({ initialEpochReward: '321.5' } as never)},
                 halving_interval = 77,
                 fee_discount_schedule = ${tx.json({ basis: 'staked', tiers: [] } as never)},
                 buyback_bps = 123,
                 burn_split_bps = 456
           WHERE id = true
        `;
        await tx`ALTER TABLE token.token_params ALTER COLUMN total_supply SET NOT NULL`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN emission_curve SET NOT NULL`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN emission_curve SET DEFAULT '{}'::jsonb`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN halving_interval SET NOT NULL`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN fee_discount_schedule SET NOT NULL`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN fee_discount_schedule SET DEFAULT '{}'::jsonb`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN buyback_bps SET NOT NULL`;
        await tx`ALTER TABLE token.token_params ALTER COLUMN burn_split_bps SET NOT NULL`;

        await tx.unsafe(readFileSync(join(drizzle, '0009_token_params_blank_preserving.sql'), 'utf8'));
        const rows = await tx<
          Array<{
            total_supply: string;
            buyback_bps: string;
            burn_split_bps: string;
            emission_curve: unknown;
            fee_discount_schedule: unknown;
          }>
        >`
          SELECT total_supply::text, buyback_bps::text, burn_split_bps::text, emission_curve, fee_discount_schedule
            FROM token.token_params WHERE id = true
        `;
        saved = rows[0];
        observed = await tx<Array<{ column_name: string; is_nullable: string; column_default: string | null }>>`
          SELECT column_name, is_nullable, column_default
            FROM information_schema.columns
           WHERE table_schema = 'token' AND table_name = 'token_params'
             AND column_name IN ('total_supply', 'emission_curve', 'halving_interval', 'fee_discount_schedule', 'buyback_bps', 'burn_split_bps')
           ORDER BY column_name
        `;
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    expect(saved).toEqual({
      total_supply: '987654321.125000000000000000',
      buyback_bps: '123',
      burn_split_bps: '456',
      emission_curve: { initialEpochReward: '321.5' },
      fee_discount_schedule: { basis: 'staked', tiers: [] },
    });
    expect(observed).toHaveLength(6);
    expect(observed.every((row) => row.is_nullable === 'YES')).toBe(true);
    expect(observed.find((row) => row.column_name === 'emission_curve')?.column_default).toBeNull();
    expect(observed.find((row) => row.column_name === 'fee_discount_schedule')?.column_default).toBeNull();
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

        const fresh = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, feeScheduleTtlMs: 0 });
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
        const fresh = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, feeScheduleTtlMs: 0 });
        await expect(fresh.accessOf(USER_A)).rejects.toMatchObject({ code: 'token.params_invalid' });
      } finally {
        await restoreFeeSchedule(original);
      }
    });
  });

  describe('real-yield distribution', () => {
    it('pays revenue to stakers and the books still close', async () => {
      await fund(USER_A, '1000');
      await fund(USER_B, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      await accrueFees('trade', '100');

      const result = await token.distributeRevenue({ windowId: 'w1', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(result.recipients).toBe(2);
      expect(formatAmount(result.distributed)).toBe('100');
      expect(await balanceOf(USER_A)).toBe('50');
      expect(await balanceOf(USER_B)).toBe('50');

      expect(ledger.totalsByAsset().IFC).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('weights by tier multiplier, not just by amount', async () => {
      await fund(USER_A, '1000');
      await fund(USER_B, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('1000'), tier: 'm12', stakeId: crypto.randomUUID() });

      await accrueFees('trade', '100');
      await token.distributeRevenue({ windowId: 'w-tier', sources: [{ module: 'trade', amount: amt('100') }] });

      const a = amt(await balanceOf(USER_A));
      const b = amt(await balanceOf(USER_B));
      expect(b > a).toBe(true);
      expect(formatAmount(a + b)).toBe('100');
    });

    it('pays a user holding TWO stakes the sum of both shares', async () => {
      await fund(USER_A, '2000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'm12', stakeId: crypto.randomUUID() });

      await accrueFees('trade', '100');
      const result = await token.distributeRevenue({ windowId: 'w-multi', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(result.recipients).toBe(1);
      expect(formatAmount(result.distributed)).toBe('100');
      expect(await balanceOf(USER_A)).toBe('100');

      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
      expect(ledger.totalsByAsset().IFC).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('weights by the multiplier stored on the stake, not by today’s ladder', async () => {
      await fund(USER_A, '1000');
      await fund(USER_B, '1000');
      const a = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      await sql`UPDATE token.stakes SET multiplier_bps = 30000 WHERE id = ${a.id}`;

      await accrueFees('trade', '100');
      await token.distributeRevenue({ windowId: 'w-snapshot', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(await balanceOf(USER_A)).toBe('75');
      expect(await balanceOf(USER_B)).toBe('25');
      expect(ledger.totalsByAsset().IFC).toBe('0');
    });

    it('distributes the exact total with no dust lost across uneven stakes', async () => {
      const users = [USER_A, USER_B, USER_C];
      const amounts = ['333.333333333333333333', '1000', '7'];

      for (const [i, user] of users.entries()) {
        await fund(user, amounts[i]!);
        await token.stake({ userId: user, amount: amt(amounts[i]!), tier: 'flex', stakeId: crypto.randomUUID() });
      }

      const revenue = '100.000000000000000001';
      await accrueFees('trade', revenue);
      const result = await token.distributeRevenue({ windowId: 'w-dust', sources: [{ module: 'trade', amount: amt(revenue) }] });

      expect(formatAmount(result.distributed)).toBe(revenue);
      expect(ledger.totalsByAsset().IFC).toBe('0');
    });

    it('is resumable — re-running a window pays nobody twice', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '100');

      await token.distributeRevenue({ windowId: 'w-retry', sources: [{ module: 'trade', amount: amt('100') }] });
      const again = await token.distributeRevenue({ windowId: 'w-retry', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(await balanceOf(USER_A)).toBe('100');
      expect(ledger.reconcile()).toEqual({ ok: true });

      expect(formatAmount(again.distributed)).toBe('0');
      expect(again.recipients).toBe(0);
      expect(again.alreadyPaid).toBe(1);
    });

    it('collapses duplicate source modules so the plan total matches what was swept', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '100');

      const result = await token.distributeRevenue({
        windowId: 'w-dup-module',
        sources: [
          { module: 'trade', amount: amt('50') },
          { module: 'trade', amount: amt('50') },
        ],
      });

      expect(formatAmount(result.distributed)).toBe('100');
      expect(result.recipients).toBe(1);
      expect(await balanceOf(USER_A)).toBe('100');
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('concurrent re-settles of the same unpaid plan report one payout, not two', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '100');

      await token.distributeRevenue({ windowId: 'w-conc', sources: [{ module: 'trade', amount: amt('100') }] });

      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          token.distributeRevenue({ windowId: 'w-conc', sources: [{ module: 'trade', amount: amt('100') }] }),
        ),
      );

      expect(results.every((r) => formatAmount(r.distributed) === '0')).toBe(true);
      expect(results.every((r) => r.recipients === 0)).toBe(true);
      expect(results.every((r) => r.alreadyPaid === 1)).toBe(true);
      expect(await balanceOf(USER_A)).toBe('100');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('does not pay a staker who joined AFTER the window was distributed', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '100');

      const first = await token.distributeRevenue({ windowId: 'w-late', sources: [{ module: 'trade', amount: amt('100') }] });
      expect(formatAmount(first.distributed)).toBe('100');
      expect(await balanceOf(USER_A)).toBe('100');
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');

      await fund(USER_B, '1000');
      await token.stake({ userId: USER_B, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const again = await token.distributeRevenue({ windowId: 'w-late', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(await balanceOf(USER_B)).toBe('0');
      expect(formatAmount(again.distributed)).toBe('0');
      expect(again.recipients).toBe(0);
      expect(again.alreadyPaid).toBe(1);

      expect(await balanceOf(USER_A)).toBe('100');
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
      expect(ledger.totalsByAsset().IFC).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('finishes a window that crashed halfway, paying only whoever was missed', async () => {
      for (const user of [USER_A, USER_B]) {
        await fund(user, '1000');
        await token.stake({ userId: user, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      }
      await accrueFees('trade', '100');

      await token.distributeRevenue({ windowId: 'w-crash', sources: [{ module: 'trade', amount: amt('100') }] });
      await sql`UPDATE token.yield_payouts SET ledger_tx_id = NULL, paid_at = NULL WHERE window_id = 'w-crash' AND user_id = ${USER_B}`;

      const resumed = await token.distributeRevenue({ windowId: 'w-crash', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(resumed.alreadyPaid).toBe(1);
      expect(resumed.recipients).toBe(1);
      expect(await balanceOf(USER_A)).toBe('50');
      expect(await balanceOf(USER_B)).toBe('50');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses a re-run that names a different revenue total for the same window', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '100');
      await token.distributeRevenue({ windowId: 'w-changed', sources: [{ module: 'trade', amount: amt('100') }] });

      await accrueFees('trade', '900');
      await expect(
        token.distributeRevenue({ windowId: 'w-changed', sources: [{ module: 'trade', amount: amt('1000') }] }),
      ).rejects.toMatchObject({ code: 'token.yield_window_mismatch' });

      expect(await balanceOf(USER_A)).toBe('100');
    });

    it('does not pay a staker who joined AFTER an empty window was claimed', async () => {
      await accrueFees('trade', '100');
      const empty = await token.distributeRevenue({ windowId: 'w-later', sources: [{ module: 'trade', amount: amt('100') }] });
      expect(empty.recipients).toBe(0);
      expect(formatAmount(empty.distributed)).toBe('0');

      const headers = await sql<Array<{ window_id: string; total_amount: string }>>`
        SELECT window_id, total_amount FROM token.yield_windows WHERE window_id = 'w-later'
      `;
      expect(headers).toHaveLength(1);
      expect(amt(headers[0]!.total_amount)).toBe(amt('100'));
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('100');

      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const again = await token.distributeRevenue({ windowId: 'w-later', sources: [{ module: 'trade', amount: amt('100') }] });
      expect(formatAmount(again.distributed)).toBe('0');
      expect(again.recipients).toBe(0);
      expect(await balanceOf(USER_A)).toBe('0');

      await accrueFees('trade', '100');
      const next = await token.distributeRevenue({ windowId: 'w-later-2', sources: [{ module: 'trade', amount: amt('100') }] });
      expect(formatAmount(next.distributed)).toBe('100');
      expect(await balanceOf(USER_A)).toBe('100');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses a different total on a previously empty window', async () => {
      await accrueFees('trade', '100');
      await token.distributeRevenue({ windowId: 'w-empty-mismatch', sources: [{ module: 'trade', amount: amt('100') }] });

      await accrueFees('trade', '50');
      await expect(
        token.distributeRevenue({ windowId: 'w-empty-mismatch', sources: [{ module: 'trade', amount: amt('150') }] }),
      ).rejects.toMatchObject({ code: 'token.yield_window_mismatch' });

      const headers = await sql<Array<{ total_amount: string }>>`
        SELECT total_amount FROM token.yield_windows WHERE window_id = 'w-empty-mismatch'
      `;
      expect(amt(headers[0]!.total_amount)).toBe(amt('100'));
      expect(await sql`SELECT user_id FROM token.yield_payouts WHERE window_id = 'w-empty-mismatch'`).toHaveLength(0);
    });

    it('sweeps into the rewards engine when nobody is staked and freezes the window id', async () => {
      await accrueFees('trade', '100');
      const result = await token.distributeRevenue({ windowId: 'w-empty', sources: [{ module: 'trade', amount: amt('100') }] });

      expect(result.recipients).toBe(0);
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('100');
      expect(ledger.totalsByAsset().IFC).toBe('0');
      expect(await sql`SELECT window_id FROM token.yield_windows WHERE window_id = 'w-empty'`).toHaveLength(1);
    });

    it('refuses a window with no revenue rather than posting nothing quietly', async () => {
      await expect(token.distributeRevenue({ windowId: 'w-zero', sources: [] })).rejects.toMatchObject({
        code: 'token.nothing_to_distribute',
      });
    });

    it('refuses a fee source larger than the houseFees pot before claiming the window', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '50');

      await expect(
        token.distributeRevenue({ windowId: 'w-overclaim', sources: [{ module: 'trade', amount: amt('100') }] }),
      ).rejects.toMatchObject({ code: 'token.yield_source_underfunded' });

      expect(await sql`SELECT window_id FROM token.yield_windows WHERE window_id = 'w-overclaim'`).toHaveLength(0);
      expect(formatAmount((await ledger.balance(houseFees('trade', 'IFC'))).amount)).toBe('50');
      expect(await balanceOf(USER_A)).toBe('0');
    });

    it('drains the source module fee account', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await accrueFees('trade', '100');

      expect(formatAmount((await ledger.balance(houseFees('trade', 'IFC'))).amount)).toBe('100');
      await token.distributeRevenue({ windowId: 'w-drain', sources: [{ module: 'trade', amount: amt('100') }] });
      expect(formatAmount((await ledger.balance(houseFees('trade', 'IFC'))).amount)).toBe('0');
    });
  });

  describe('buyback and burn', () => {
    it('settleBuybackFill burns the fill split from the rewards engine', async () => {
      await ledger.post(recipes.mintEmission({ epoch: 0, assetId: 'IFC', amount: amt('10'), destination: rewardsEngine('IFC') }));
      const runId = crypto.randomUUID();
      const result = await token.settleBuybackFill({
        runId,
        revenueWindow: { from: new Date('2026-07-01T00:00:00.000Z'), to: new Date('2026-07-08T00:00:00.000Z') },
        revenueTotal: { USDT: '100' },
        tokensBought: amt('10'),
      });
      expect(result).toEqual({ runId, burned: amt('6'), toRewards: amt('4') });
      expect(await burnIfC()).toBe(amt('6'));
      expect(await engineIfC()).toBe(amt('4'));
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows[0]?.status).toBe('settled');
      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('settled recordBuyback(tokensBought=1000) moves that many on the ledger (buy into engine + burn toBurn)', async () => {
      await accrueFees('trade', '1000');
      await token.distributeRevenue({ windowId: 'w-bb-delta', sources: [{ module: 'trade', amount: amt('1000') }] });

      const engineBefore = await engineIfC();
      const burnBefore = await burnIfC();
      const input = {
        runId: crypto.randomUUID(),
        revenueWindow: { from: new Date('2026-07-01'), to: new Date('2026-07-07') },
        revenueTotal: { IFC: '1000' },
        tokensBought: amt('1000'),
      };

      let settled: { runId: string; burned: bigint; toRewards: bigint } | undefined;
      try {
        settled = await token.recordBuyback(input);
      } catch (err) {
        expect(err).toMatchObject({ name: 'TokenError', code: 'token.buyback_tokens_unmoved' });
        expect(await engineIfC()).toBe(engineBefore);
        expect(await burnIfC()).toBe(burnBefore);
        expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
        expect(bus.emitted('buybackExecuted')).toHaveLength(0);
        expect(ledger.reconcile()).toEqual({ ok: true });
        return;
      }

      const engineDelta = (await engineIfC()) - engineBefore;
      const burnDelta = (await burnIfC()) - burnBefore;
      expect(engineDelta + burnDelta).toBe(input.tokensBought);
      expect(settled.burned + settled.toRewards).toBe(input.tokensBought);
    });

    it('refuses to settle a positive tokensBought when the burn split is zero — zero posts is not a buy', async () => {
      const zeroBurn = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        buyback: { buybackBps: 5_000, burnSplitBps: 0 },
      });
      await accrueFees('trade', '1000');
      await zeroBurn.distributeRevenue({ windowId: 'w-bb-zero-split', sources: [{ module: 'trade', amount: amt('1000') }] });

      const engineBefore = await engineIfC();
      await expect(
        zeroBurn.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: { from: new Date('2026-07-01'), to: new Date('2026-07-07') },
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ name: 'TokenError', code: 'token.buyback_tokens_unmoved' });

      expect(await engineIfC()).toBe(engineBefore);
      expect(await burnIfC()).toBe(0n);
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
    });

    it("resumes a pending claim with the burn it recorded, not one recomputed from today's split", async () => {
      await ledger.post(recipes.mintEmission({ epoch: 0, assetId: 'IFC', amount: amt('1000'), destination: rewardsEngine('IFC') }));
      const runId = crypto.randomUUID();
      const window = { from: new Date('2026-09-01'), to: new Date('2026-09-07') };
      await seedBuybackRun({ runId, window, tokensBought: '500', toBurn: '300', toRewards: '200', status: 'pending', ageSeconds: 3600 });

      const moved = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        buyback: { buybackBps: 5_000, burnSplitBps: 8_000 },
      });
      const result = await moved.settleBuybackFill({
        runId,
        revenueWindow: window,
        revenueTotal: { IFC: '1000' },
        tokensBought: amt('500'),
      });

      expect(result).toEqual({ runId, burned: amt('300'), toRewards: amt('200') });
      expect(await burnIfC()).toBe(amt('300'));
      const rows = await sql<Array<{ status: string; tokens_burned: string }>>`
        SELECT status, tokens_burned::text FROM token.buyback_runs WHERE id = ${runId}
      `;
      expect(rows[0]?.status).toBe('settled');
      expect(amt(rows[0]!.tokens_burned)).toBe(amt('300'));
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('retries a settled run without re-posting', async () => {
      const runId = crypto.randomUUID();
      const window = { from: new Date('2026-08-01'), to: new Date('2026-08-07') };
      await seedBuybackRun({ runId, window, tokensBought: '500', toBurn: '300', toRewards: '200' });

      const input = {
        runId,
        revenueWindow: window,
        revenueTotal: { IFC: '1000' },
        tokensBought: amt('500'),
      };

      const first = await token.recordBuyback(input);
      const burnedAfterFirst = await token.burnedSupply();
      const second = await token.recordBuyback(input);

      const rows = await sql`SELECT id FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows).toHaveLength(1);
      expect(await token.burnedSupply()).toBe(burnedAfterFirst);
      expect(second).toEqual(first);
      expect(first).toEqual({ runId, burned: amt('300'), toRewards: amt('200') });
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('does not emit buybackExecuted when the buy never moved on the ledger', async () => {
      await accrueFees('trade', '777');
      await token.distributeRevenue({ windowId: 'w-bb3', sources: [{ module: 'trade', amount: amt('777') }] });

      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: { from: new Date('2026-09-01'), to: new Date('2026-09-07') },
          revenueTotal: { IFC: '777' },
          tokensBought: amt('777'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
    });

    it('refuses tokensBought=0 before claiming the window — zero must not spend the interval', async () => {
      const window = { from: new Date('2026-10-01T00:00:00Z'), to: new Date('2026-10-08T00:00:00Z') };

      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: window,
          revenueTotal: { IFC: '0' },
          tokensBought: amt('0'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_revenue_invalid' });

      const rows = await sql`SELECT id FROM token.buyback_runs`;
      expect(rows).toHaveLength(0);
      expect(await token.burnedSupply()).toBe(0n);

      await accrueFees('trade', '500');
      await token.distributeRevenue({ windowId: 'w-bb-zero-then-real', sources: [{ module: 'trade', amount: amt('500') }] });
      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: window,
          revenueTotal: { IFC: '500' },
          tokensBought: amt('500'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(await token.burnedSupply()).toBe(0n);
    });

    it('treasury.burned is burnedSupply, and lastBuyback is the latest settled run', async () => {
      const empty = await token.treasuryView();
      expect(empty).toEqual({
        minted: null,
        burned: '0',
        bought: null,
        toRewards: null,
        distributed: null,
        lastBuyback: null,
      });
      expect(empty.burned).toBe(formatAmount(await token.burnedSupply()));

      await sql`
        INSERT INTO token.emission_epochs (epoch, scheduled_amount, mined_amount, closed)
        VALUES (0, 100, 12.5, true), (1, 100, 50, false)
      `;
      await sql`
        INSERT INTO token.yield_payouts (window_id, user_id, amount, ledger_tx_id, paid_at)
        VALUES
          ('w-paid', ${USER_A}::uuid, 3.25, 'tx-treasury', now()),
          ('w-planned', ${USER_A}::uuid, 9, NULL, NULL)
      `;
      await sql`
        INSERT INTO token.buyback_runs (
          id, revenue_window_from, revenue_window_to, revenue_total,
          tokens_bought, tokens_burned, tokens_to_rewards, status, executed_at
        ) VALUES
          (
            '11111111-1111-4111-8111-111111111111',
            '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', ${sql.json({ IFC: '10' } as never)},
            10, 4, 6, 'settled', '2026-01-15T00:00:00Z'
          ),
          (
            '00000000-0000-4000-8000-000000000001',
            '2026-06-01T00:00:00Z', '2026-06-15T00:00:00Z', ${sql.json({ IFC: '2' } as never)},
            2, 1, 1, 'settled', '2026-06-01T00:00:00Z'
          ),
          (
            'ffffffff-ffff-4fff-8fff-ffffffffffff',
            '2026-06-15T00:00:00Z', '2026-07-01T00:00:00Z', ${sql.json({ IFC: '5' } as never)},
            5, 3, 2, 'settled', '2026-06-01T00:00:00Z'
          ),
          (
            '22222222-2222-4222-8222-222222222222',
            '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z', ${sql.json({ IFC: '100' } as never)},
            100, 80, 20, 'pending', '2026-12-15T00:00:00Z'
          )
      `;
      await ledger.post(recipes.mintEmission({ epoch: 90, assetId: 'IFC', amount: amt('7'), destination: rewardsEngine('IFC') }));
      await ledger.post(recipes.burn({ runId: 'treasury-not-a-buyback', assetId: 'IFC', amount: amt('7'), from: rewardsEngine('IFC') }));

      const view = await token.treasuryView();
      expect(view.burned).toBe(formatAmount(await token.burnedSupply()));
      expect(view.burned).toBe('7');
      expect(view.burned).not.toBe('8');
      expect(view.minted).toBe('12.5');
      expect(view.bought).toBe('17');
      expect(view.toRewards).toBe('9');
      expect(view.distributed).toBe('3.25');
      expect(view.lastBuyback).toEqual({
        bought: '5',
        burned: '3',
        toRewards: '2',
        executedAt: '2026-06-01T00:00:00.000Z',
      });
    });
  });

  describe('buyback window claim (irreversible-leg ordering)', () => {
    async function fundRewards(amount: string, windowId: string) {
      await accrueFees('trade', amount);
      await token.distributeRevenue({ windowId, sources: [{ module: 'trade', amount: amt(amount) }] });
    }

    const JULY = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-08-01T00:00:00Z') };

    it('refuses a NEW run id over an identical window and burns nothing the second time', async () => {
      await fundRewards('4000', 'w-claim-identical');
      const heldId = crypto.randomUUID();
      await seedBuybackRun({ runId: heldId, window: JULY });
      const burnedAfterFirst = await token.burnedSupply();

      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ name: 'TokenError', code: 'token.buyback_window_overlap' });

      expect(await token.burnedSupply()).toBe(burnedAfterFirst);
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(1);
      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses by NAME, never as a raw Postgres error', async () => {
      await fundRewards('4000', 'w-claim-named');
      const heldId = crypto.randomUUID();
      await seedBuybackRun({ runId: heldId, window: JULY });

      const err = await token
        .recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        })
        .then(
          () => null,
          (e: unknown) => e,
        );

      expect(err).toBeInstanceOf(TokenError);
      expect((err as TokenError).code).toBe('token.buyback_window_overlap');
      expect((err as { code: string }).code).not.toBe('23505');
      expect((err as { code: string }).code).not.toBe('23P01');
      expect((err as Error).message).toContain(heldId);
    });

    it.each([
      ['nested inside', { from: new Date('2026-07-10T00:00:00Z'), to: new Date('2026-07-20T00:00:00Z') }],
      ['strictly containing', { from: new Date('2026-06-01T00:00:00Z'), to: new Date('2026-09-01T00:00:00Z') }],
      ['overlapping the tail by a day', { from: new Date('2026-07-31T00:00:00Z'), to: new Date('2026-08-15T00:00:00Z') }],
      ['overlapping the head by a day', { from: new Date('2026-06-20T00:00:00Z'), to: new Date('2026-07-02T00:00:00Z') }],
      ['one second short of the end', { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-07-31T23:59:59Z') }],
      ['one second past the start', { from: new Date('2026-07-01T00:00:01Z'), to: new Date('2026-08-01T00:00:00Z') }],
    ])('refuses a window %s an already-claimed one, and burns nothing', async (_label, overlapping) => {
      await fundRewards('4000', `w-claim-${_label.replace(/\s+/g, '-')}`);
      await seedBuybackRun({ runId: crypto.randomUUID(), window: JULY });
      const burnedAfterFirst = await token.burnedSupply();

      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: overlapping,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ name: 'TokenError', code: 'token.buyback_window_overlap' });

      expect(formatAmount(await token.burnedSupply())).toBe(formatAmount(burnedAfterFirst));
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('allows contiguous half-open windows — [a, b) then [b, c)', async () => {
      await fundRewards('4000', 'w-claim-contiguous');

      const julyWindow = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-08-01T00:00:00Z') };
      const augustWindow = { from: new Date('2026-08-01T00:00:00Z'), to: new Date('2026-09-01T00:00:00Z') };
      await seedBuybackRun({ runId: crypto.randomUUID(), window: julyWindow });
      await seedBuybackRun({ runId: crypto.randomUUID(), window: augustWindow });

      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(2);
      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: augustWindow,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_window_overlap' });
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('concurrent same-window claims: each unmoved or overlap, never a buy or a raw PG crash', async () => {
      const results = await Promise.allSettled([
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ]);

      expect(results.every((r) => r.status === 'rejected' && r.reason instanceof TokenError)).toBe(true);
      for (const r of results) {
        const code = r.status === 'rejected' ? (r.reason as TokenError).code : 'ok';
        expect(['token.buyback_tokens_unmoved', 'token.buyback_window_overlap']).toContain(code);
      }
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(formatAmount(await token.burnedSupply())).toBe('0');
      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('leaves no claim behind when tokensBought cannot move, so the window stays available', async () => {
      const runId = crypto.randomUUID();
      await expect(
        token.recordBuyback({
          runId,
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(formatAmount(await token.burnedSupply())).toBe('0');

      await fundRewards('2000', 'w-claim-released');
      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('releases a pending crash that never posted, rather than completing a fee-funded burn', async () => {
      await fundRewards('2000', 'w-claim-crash');

      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY, status: 'pending' });
      expect(formatAmount(await token.burnedSupply())).toBe('0');

      await expect(
        token.recordBuyback({
          runId,
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      expect(await token.burnedSupply()).toBe(0n);
      expect(await sql`SELECT id FROM token.buyback_runs WHERE id = ${runId}`).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('keeps a YOUNG pending claim even when the ledger says the burn is not booked (a late burn may still land)', async () => {
      await fundRewards('2000', 'w-claim-young');
      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY, status: 'pending', ageSeconds: 5 });

      await expect(
        token.recordBuyback({ runId, revenueWindow: JULY, revenueTotal: { IFC: '1000' }, tokensBought: amt('1000') }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      expect(await sql`SELECT id FROM token.buyback_runs WHERE id = ${runId}`).toHaveLength(1);
    });

    it('keeps a claim with an old created_at when the last burn attempt is still inside the quiet period', async () => {
      await fundRewards('2000', 'w-claim-last-post');
      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY, status: 'pending', ageSeconds: 3600, lastPostAgeSeconds: 5 });

      await expect(
        token.recordBuyback({ runId, revenueWindow: JULY, revenueTotal: { IFC: '1000' }, tokensBought: amt('1000') }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      expect(await sql`SELECT id FROM token.buyback_runs WHERE id = ${runId}`).toHaveLength(1);
      expect(await token.burnedSupply()).toBe(0n);
    });

    it('a late burn and recordBuyback cannot both pass the quiet period', async () => {
      await ledger.post(recipes.mintEmission({ epoch: 0, assetId: 'IFC', amount: amt('1000'), destination: rewardsEngine('IFC') }));
      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY, status: 'pending', ageSeconds: 3600, lastPostAgeSeconds: 3600 });
      const input = {
        runId,
        revenueWindow: JULY,
        revenueTotal: { IFC: '1000' },
        tokensBought: amt('1000'),
      };

      let releaseGate!: () => void;
      const releaseDone = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      let burnEntered!: () => void;
      const burnInPost = new Promise<void>((resolve) => {
        burnEntered = resolve;
      });
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (tx) => {
        const [clock] = await sql<Array<{ created_old: boolean; post_young: boolean }>>`
          SELECT
            (clock_timestamp() - created_at) > make_interval(secs => 120) AS created_old,
            last_post_at IS NOT NULL AND (clock_timestamp() - last_post_at) < make_interval(secs => 120) AS post_young
            FROM token.buyback_runs WHERE id = ${runId}
        `;
        expect(clock?.created_old).toBe(true);
        expect(clock?.post_young).toBe(true);
        burnEntered();
        await releaseDone;
        return realPost(tx);
      };

      const burning = token.settleBuybackFill(input);
      await burnInPost;
      await expect(token.recordBuyback(input)).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });
      expect(await sql`SELECT id FROM token.buyback_runs WHERE id = ${runId}`).toHaveLength(1);
      expect(await token.burnedSupply()).toBe(0n);
      releaseGate();

      await expect(burning).resolves.toMatchObject({ runId, burned: amt('600'), toRewards: amt('400') });
      expect(await burnIfC()).toBe(amt('600'));
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows[0]?.status).toBe('settled');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('keeps a fresh run when its retried burn is refused for funds after an earlier attempt burned', async () => {
      const runId = crypto.randomUUID();
      const input = { runId, revenueWindow: JULY, revenueTotal: { IFC: '1000' }, tokensBought: amt('1000') };
      await ledger.post(recipes.mintEmission({ epoch: 0, assetId: 'IFC', amount: amt('1000'), destination: rewardsEngine('IFC') }));
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (tx) => {
        if (tx.reason !== 'token.burn') return realPost(tx);
        await realPost(tx);
        const refused = new InsufficientFundsError('synthetic-account', 'IFC', '600', '0');
        stampPostAttempts(refused, 2);
        throw refused;
      };

      await expect(token.settleBuybackFill(input)).rejects.toThrow(/Insufficient/);

      expect(await burnIfC()).toBe(amt('600'));
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('pending');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('an insufficient-funds rollback from a fresh settleBuybackFill does not delete a concurrent retry that stamped after it', async () => {
      const runId = crypto.randomUUID();
      const input = {
        runId,
        revenueWindow: JULY,
        revenueTotal: { IFC: '1000' },
        tokensBought: amt('1000'),
      };

      let releaseRetryBurn!: () => void;
      const retryBurnCanFinish = new Promise<void>((resolve) => {
        releaseRetryBurn = resolve;
      });
      let retryStamped!: () => void;
      const retryEnteredBurn = new Promise<void>((resolve) => {
        retryStamped = resolve;
      });
      let retryPromise: Promise<{ runId: string; burned: bigint; toRewards: bigint }> | null = null;
      let calls = 0;
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (tx) => {
        if (tx.reason !== 'token.burn') return realPost(tx);
        calls += 1;
        if (calls === 1) {
          let insufficient!: unknown;
          try {
            await realPost(tx);
          } catch (err) {
            insufficient = err;
          }
          await realPost(recipes.mintEmission({ epoch: 0, assetId: 'IFC', amount: amt('1000'), destination: rewardsEngine('IFC') }));
          retryPromise = token.settleBuybackFill(input);
          await retryEnteredBurn;
          throw insufficient;
        }
        retryStamped();
        await retryBurnCanFinish;
        return realPost(tx);
      };

      await expect(token.settleBuybackFill(input)).rejects.toThrow(/insufficient/i);
      releaseRetryBurn();
      await expect(retryPromise).resolves.toMatchObject({ runId, burned: amt('600'), toRewards: amt('400') });

      expect(await burnIfC()).toBe(amt('600'));
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('settled');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    function s2sShapedLedger(inner: MemoryLedger): MemoryLedgerBook {
      return {
        post: inner.post.bind(inner),
        balance: inner.balance.bind(inner),
        balances: inner.balances.bind(inner),
        getTx: async () => {
          throw new Error('getTx is not exposed over the internal ledger API — query svc-ledger directly');
        },
        getTxByKey: async () => {
          throw new Error('getTxByKey is not exposed over the internal ledger API — query svc-ledger directly');
        },
      };
    }

    it('keeps a pending claim if the old fee-funded burn already landed — does not hide it, does not settle', async () => {
      await fundRewards('2000', 'w-claim-orphan-burn');
      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY, status: 'pending' });
      await ledger.post(recipes.burn({ runId, assetId: 'IFC', amount: amt('600'), from: rewardsEngine('IFC') }));
      const burnedAfterPost = await token.burnedSupply();
      expect(burnedAfterPost).toBe(amt('600'));

      await expect(
        token.recordBuyback({
          runId,
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      expect(await token.burnedSupply()).toBe(burnedAfterPost);
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows[0]?.status).toBe('pending');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('live getTxByKey throw on a FRESH run is token.buyback_tokens_unmoved, not a 500 — claim released', async () => {
      const live = new TokenService(sql, tokenLedgerOver(s2sShapedLedger(ledger)), bus, options);
      const runId = crypto.randomUUID();
      const err = await live
        .recordBuyback({
          runId,
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        })
        .then(
          () => null,
          (e: unknown) => e,
        );

      expect(err).toBeInstanceOf(TokenError);
      expect((err as TokenError).code).toBe('token.buyback_tokens_unmoved');
      expect((err as Error).message).not.toMatch(/getTxByKey/);
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
    });

    it('live getTxByKey throw on a pending retry stays TokenError — unknown lookup does not hide or settle', async () => {
      const live = new TokenService(sql, tokenLedgerOver(s2sShapedLedger(ledger)), bus, options);
      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY, status: 'pending' });

      const err = await live
        .recordBuyback({
          runId,
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        })
        .then(
          () => null,
          (e: unknown) => e,
        );

      expect(err).toBeInstanceOf(TokenError);
      expect((err as TokenError).code).toBe('token.buyback_tokens_unmoved');
      expect((err as Error).message).not.toMatch(/getTxByKey/);
      const rows = await sql<Array<{ status: string }>>`SELECT status FROM token.buyback_runs WHERE id = ${runId}`;
      expect(rows[0]?.status).toBe('pending');
      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
    });

    it('does not settle from coincidental engine+burn deltas — this run posted no recipe', async () => {
      const inner = ledger;
      const reads = new Map<string, number>();
      const lying: MemoryLedgerBook = {
        post: inner.post.bind(inner),
        balances: inner.balances.bind(inner),
        getTx: inner.getTx.bind(inner),
        getTxByKey: inner.getTxByKey.bind(inner),
        async balance(ref) {
          const real = await inner.balance(ref);
          const n = (reads.get(ref.ownerId) ?? 0) + 1;
          reads.set(ref.ownerId, n);
          if (ref.ownerId === 'rewards-engine' && n >= 2) return { ...real, amount: real.amount + amt('1000') };
          return real;
        },
      };
      const paper = new TokenService(sql, tokenLedgerOver(lying), bus, options);
      await expect(
        paper.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: JULY,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ name: 'TokenError', code: 'token.buyback_tokens_unmoved' });
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(bus.emitted('buybackExecuted')).toHaveLength(0);
    });

    it('refuses to post one run id against another run id’s window, and burns nothing', async () => {
      await fundRewards('4000', 'w-claim-mismatch');

      const runId = crypto.randomUUID();
      await seedBuybackRun({ runId, window: JULY });
      const burnedAfterFirst = await token.burnedSupply();

      await expect(
        token.recordBuyback({
          runId,
          revenueWindow: { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z') },
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ name: 'TokenError', code: 'token.buyback_run_conflict' });

      expect(formatAmount(await token.burnedSupply())).toBe(formatAmount(burnedAfterFirst));
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(1);
    });

    it('refuses an empty or inverted window by name, before anything is claimed', async () => {
      await fundRewards('2000', 'w-claim-inverted');
      const instant = new Date('2026-07-01T00:00:00Z');

      for (const bad of [
        { from: instant, to: instant },
        { from: new Date('2026-08-01T00:00:00Z'), to: new Date('2026-07-01T00:00:00Z') },
      ]) {
        await expect(
          token.recordBuyback({
            runId: crypto.randomUUID(),
            revenueWindow: bad,
            revenueTotal: { IFC: '1000' },
            tokensBought: amt('1000'),
          }),
        ).rejects.toMatchObject({ name: 'TokenError', code: 'token.buyback_window_invalid' });
      }

      expect(formatAmount(await token.burnedSupply())).toBe('0');
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
    });
  });

  describe('buyback revenueTotal validation', () => {
    const WINDOW = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-08-01T00:00:00Z') };

    async function attempt(revenueTotal: Record<string, string>) {
      await accrueFees('trade', '2000');
      await token.distributeRevenue({ windowId: `w-rt-${Math.random()}`, sources: [{ module: 'trade', amount: amt('2000') }] });
      return token.recordBuyback({
        runId: crypto.randomUUID(),
        revenueWindow: WINDOW,
        revenueTotal,
        tokensBought: amt('1000'),
      });
    }

    it.each([
      ['not a number at all', { IFC: 'not-a-number' }],
      ['negative revenue', { IFC: '-999' }],
      ['exponent notation', { BTC: '1e400' }],
      ['more precision than the ledger carries', { IFC: '1.0000000000000000001' }],
      ['an empty asset id', { '': '100' }],
      ['whitespace in the asset id', { 'IF C': '100' }],
      ['a number, not a decimal string (§0.6)', { IFC: 1000 as unknown as string }],
    ])('refuses %s, and burns nothing', async (_label, revenueTotal) => {
      await expect(attempt(revenueTotal)).rejects.toMatchObject({
        name: 'TokenError',
        code: 'token.buyback_revenue_invalid',
      });

      expect(formatAmount(await token.burnedSupply())).toBe('0');
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
    });

    it('accepts one canonical spelling of each amount far enough to refuse unmoved, not revenue_invalid', async () => {
      await expect(attempt({ IFC: '1000.000', USDT: '0.50', BTC: '0' })).rejects.toMatchObject({
        name: 'TokenError',
        code: 'token.buyback_tokens_unmoved',
      });
      expect(await sql`SELECT id FROM token.buyback_runs`).toHaveLength(0);
      expect(formatAmount(await token.burnedSupply())).toBe('0');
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

    it('traces recordBuyback as a money path, like every other money method', async () => {
      await accrueFees('trade', '2000');
      await token.distributeRevenue({ windowId: 'w-trace', sources: [{ module: 'trade', amount: amt('2000') }] });
      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-08-01T00:00:00Z') },
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_tokens_unmoved' });

      const buyback = spans.find((s) => s.name === 'token.recordBuyback');
      expect(buyback, `no token.recordBuyback span — saw ${spans.map((s) => s.name).join(', ')}`).toBeDefined();
      expect(buyback!.attributes['intafaced.money_path']).toBe(true);
      expect(buyback!.attributes['intafaced.operation']).toBe('buyback');
      expect(typeof buyback!.attributes['intafaced.amount']).toBe('string');
      expect(buyback!.attributes['intafaced.error_code']).toBe('token.buyback_tokens_unmoved');
    });

    it('keeps the refusal on the span rather than losing it', async () => {
      const window = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-08-01T00:00:00Z') };

      await accrueFees('trade', '4000');
      await token.distributeRevenue({ windowId: 'w-trace-2', sources: [{ module: 'trade', amount: amt('4000') }] });
      await seedBuybackRun({ runId: crypto.randomUUID(), window });

      await expect(
        token.recordBuyback({
          runId: crypto.randomUUID(),
          revenueWindow: window,
          revenueTotal: { IFC: '1000' },
          tokensBought: amt('1000'),
        }),
      ).rejects.toMatchObject({ code: 'token.buyback_window_overlap' });

      const buyback = spans.find((s) => s.name === 'token.recordBuyback');
      expect(spans.filter((s) => s.name === 'token.recordBuyback')).toHaveLength(1);
      expect(buyback!.attributes['intafaced.error_code']).toBe('token.buyback_window_overlap');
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

    const dbToken = () => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, loadParamsFromDb: true, feeScheduleTtlMs: 0 });

    it('refuses to price a fee discount rather than falling back to the compiled schedule', async () => {
      await expect(dbToken().feeDiscountSchedule()).rejects.toMatchObject({ code: 'token.params_missing' });
    });

    it('refuses to split a buyback rather than inventing the split', async () => {
      await expect(dbToken().buybackParams()).rejects.toMatchObject({ code: 'token.params_missing' });
    });

    it('refuses to mint rather than emitting against a curve nobody configured', async () => {
      await expect(dbToken().mintEpoch(0)).rejects.toMatchObject({ code: 'token.params_missing' });

      const rows = await sql`SELECT epoch FROM token.emission_epochs`;
      expect(rows).toHaveLength(0);
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
    });
  });

  describe('a deployment whose token_params values are invalid', () => {
    let original: {
      buyback_bps: string;
      burn_split_bps: string;
      total_supply: string;
      halving_interval: number;
      emission_curve: unknown;
    };

    beforeEach(async () => {
      const rows = await sql<
        Array<{
          buyback_bps: string;
          burn_split_bps: string;
          total_supply: string;
          halving_interval: number;
          emission_curve: unknown;
        }>
      >`SELECT buyback_bps::text, burn_split_bps::text, total_supply::text, halving_interval, emission_curve FROM token.token_params WHERE id = true`;
      original = rows[0]!;
    });

    afterEach(async () => {
      await sql`
        UPDATE token.token_params SET
          buyback_bps = ${original.buyback_bps}::numeric,
          burn_split_bps = ${original.burn_split_bps}::numeric,
          total_supply = ${original.total_supply}::numeric,
          halving_interval = ${original.halving_interval},
          emission_curve = ${sql.json(original.emission_curve as never)}
        WHERE id = true
      `;
    });

    const dbToken = () => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, loadParamsFromDb: true, feeScheduleTtlMs: 0 });

    it('refuses an emission_curve that is not an object before minting', async () => {
      await sql`
        UPDATE token.token_params SET
          total_supply = 1000,
          halving_interval = 1,
          emission_curve = ${sql.json([] as never)}
        WHERE id = true
      `;
      await expect(dbToken().mintEpoch(0)).rejects.toMatchObject({ code: 'token.params_invalid' });
      const rows = await sql`SELECT epoch FROM token.emission_epochs`;
      expect(rows).toHaveLength(0);
    });

    it('refuses an emission_curve missing initialEpochReward before minting', async () => {
      await sql`
        UPDATE token.token_params SET
          total_supply = 1000,
          halving_interval = 1,
          emission_curve = ${sql.json({ kind: 'halving' } as never)}
        WHERE id = true
      `;
      await expect(dbToken().mintEpoch(0)).rejects.toMatchObject({
        code: 'token.params_unset',
        config: 'token_params.emission_curve.initialEpochReward',
      });
      const rows = await sql`SELECT epoch FROM token.emission_epochs`;
      expect(rows).toHaveLength(0);
    });

    it('refuses a JSON-number initialEpochReward before minting', async () => {
      await sql`
        UPDATE token.token_params SET
          total_supply = 1000,
          halving_interval = 1,
          emission_curve = ${sql.json({ initialEpochReward: 2500 } as never)}
        WHERE id = true
      `;
      await expect(dbToken().mintEpoch(0)).rejects.toMatchObject({ code: 'token.params_invalid' });
      const rows = await sql`SELECT epoch FROM token.emission_epochs`;
      expect(rows).toHaveLength(0);
    });
  });

  describe('emissions', () => {
    it('mints an epoch exactly once', async () => {
      const first = await token.mintEpoch(0);
      expect(first.minted).toBeGreaterThan(0n);

      await expect(token.mintEpoch(0)).rejects.toMatchObject({ code: 'token.epoch_closed' });

      const rows = await sql<Array<{ epoch: number; closed: boolean }>>`SELECT epoch, closed FROM token.emission_epochs`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.closed).toBe(true);
    });

    it('mints into the destination and keeps the books closed', async () => {
      const { minted } = await token.mintEpoch(0);
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe(formatAmount(minted));
      expect(ledger.totalsByAsset().IFC).toBe('0');
    });

    it('emits less in a later halving era', async () => {
      const early = await token.mintEpoch(0);
      const later = await token.mintEpoch(DEFAULT_EMISSION_PARAMS.halvingIntervalEpochs);
      expect(later.minted).toBeLessThan(early.minted);
    });

    it('refuses to mint once the schedule is exhausted', async () => {
      await expect(token.mintEpoch(10_000_000)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
    });

    describe('against a retuned curve', () => {
      let original: { total_supply: string; halving_interval: number; emission_curve: unknown };

      const dbToken = () =>
        new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, loadParamsFromDb: true, feeScheduleTtlMs: 0 });

      const setParams = async (totalSupply: string, initialEpochReward: string) => {
        await sql`
          UPDATE token.token_params
             SET total_supply = ${totalSupply}::numeric, halving_interval = 1000,
                 emission_curve = ${sql.json({ initialEpochReward } as never)}
           WHERE id = true
        `;
      };

      beforeEach(async () => {
        const rows = await sql<Array<typeof original>>`
          SELECT total_supply::text, halving_interval, emission_curve FROM token.token_params WHERE id = true
        `;
        original = rows[0]!;
      });

      afterEach(async () => {
        await sql`
          UPDATE token.token_params
             SET total_supply = ${original.total_supply}::numeric,
                 halving_interval = ${original.halving_interval},
                 emission_curve = ${sql.json(original.emission_curve as never)}
           WHERE id = true
        `;
      });

      it('refuses to mint past the cap after the curve underneath it is retuned down', async () => {
        await setParams('100', '100');
        const first = await dbToken().mintEpoch(0);
        expect(formatAmount(first.minted)).toBe('100');

        await setParams('100', '1');

        await expect(dbToken().mintEpoch(1)).rejects.toMatchObject({ code: 'token.supply_exhausted' });

        const rows = await sql<Array<{ total: string }>>`SELECT COALESCE(SUM(mined_amount), 0) AS total FROM token.emission_epochs`;
        expect(formatAmount(amt(rows[0]!.total))).toBe('100');
        expect(ledger.totalsByAsset().IFC).toBe('0');
      });

      it('refuses to mint past a cap that has been lowered under an already-emitted supply', async () => {
        await setParams('1000', '100');
        await dbToken().mintEpoch(0);
        await dbToken().mintEpoch(1);

        await sql`UPDATE token.token_params SET total_supply = 150 WHERE id = true`;

        await expect(dbToken().mintEpoch(2)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
      });
    });

    describe('with a deployment running its own symbol', () => {
      const withSymbol = () => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, assetId: 'TST' });

      it('mints into the CONFIGURED asset’s rewards engine, not IFC', async () => {
        const { minted } = await withSymbol().mintEpoch(0);

        expect(formatAmount((await ledger.balance(rewardsEngine('TST'))).amount)).toBe(formatAmount(minted));
        expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
        expect(ledger.totalsByAsset().TST).toBe('0');
      });

      it('mints the next epoch into the configured asset too', async () => {
        const { minted } = await withSymbol().mintNextEpoch();

        expect(formatAmount((await ledger.balance(rewardsEngine('TST'))).amount)).toBe(formatAmount(minted));
        expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
      });

      it('takes no destination: another asset’s account is never minted into', async () => {
        // @ts-expect-error mintEpoch takes the epoch alone
        const { minted } = await withSymbol().mintEpoch(0, rewardsEngine('IFC'));

        expect(formatAmount((await ledger.balance(rewardsEngine('TST'))).amount)).toBe(formatAmount(minted));
        expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('0');
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = true`).toHaveLength(1);
      });
    });

    describe('emission time gate (one epoch length between NEW epochs, database clock)', () => {
      const DAY = 86_400_000;
      const gated = () => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: DAY });
      const backdate = (interval: string) =>
        sql.unsafe(`UPDATE token.emission_epochs SET created_at = created_at - interval '${interval}'`);
      const ifc = async () => (await ledger.balance(rewardsEngine('IFC'))).amount;

      it('allows the very first epoch (no previous row)', async () => {
        const first = await gated().mintNextEpoch();
        expect(first.epoch).toBe(0);
        expect(first.minted).toBeGreaterThan(0n);
      });

      it('defaults to one day when no length is passed (gate is ON unless explicitly 0)', async () => {
        const dflt = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: undefined });
        await dflt.mintNextEpoch();
        await expect(dflt.mintNextEpoch()).rejects.toMatchObject({ code: 'token.epoch_too_early' });
      });

      it('rejects a bad length at construction', () => {
        expect(() => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: -1 })).toThrow(/emissionEpochMs/);
        expect(() => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: 1.5 })).toThrow(/emissionEpochMs/);
      });

      it('refuses a second epoch right away with token.epoch_too_early and the time left, and mints nothing', async () => {
        const svc = gated();
        const first = await svc.mintNextEpoch();
        const err = await svc.mintNextEpoch().then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(TokenError);
        const te = err as TokenError;
        expect(te.code).toBe('token.epoch_too_early');
        expect(te.message).toMatch(/Epoch 1 cannot start yet/);
        expect(te.message).toMatch(/epoch 0 was claimed/);
        expect(te.message).toMatch(/wait 1d more/);
        expect(te.retryAfterMs).toBeGreaterThan(DAY - 60_000);
        expect(te.retryAfterMs).toBeLessThanOrEqual(DAY);
        expect(await sql`SELECT epoch FROM token.emission_epochs`).toHaveLength(1);
        expect(await ifc()).toBe(first.minted);
        expect(await svc.nextEmissionEpoch()).toBe(1);
      });

      it('refuses just short of a day, allows once a day has passed on the database clock', async () => {
        const svc = gated();
        await svc.mintNextEpoch();
        await backdate('23 hours');
        const early = await svc.mintNextEpoch().then(
          () => null,
          (e: unknown) => e as TokenError,
        );
        expect(early?.code).toBe('token.epoch_too_early');
        expect(early?.retryAfterMs).toBeGreaterThan(3_600_000 - 60_000);
        expect(early?.retryAfterMs).toBeLessThanOrEqual(3_600_000);
        expect(early?.message).toMatch(/wait (59m|1h)/);

        await backdate('2 hours');
        const second = await svc.mintNextEpoch();
        expect(second.epoch).toBe(1);
        await expect(svc.mintNextEpoch()).rejects.toMatchObject({ code: 'token.epoch_too_early' });
      });

      it('the gate reads the newest claim, not the first', async () => {
        const svc = gated();
        await svc.mintNextEpoch();
        await backdate('3 days');
        await svc.mintNextEpoch();
        await expect(svc.mintNextEpoch()).rejects.toMatchObject({ code: 'token.epoch_too_early' });
      });

      it('resuming a claimed-but-unclosed epoch right away is NOT refused and mints exactly once', async () => {
        const svc = gated();
        const first = await svc.mintNextEpoch();
        await backdate('1 day');

        const realPost = ledger.post.bind(ledger);
        let failOnce = true;
        ledger.post = async (tx) => {
          const result = await realPost(tx);
          if (failOnce) {
            failOnce = false;
            throw new Error('simulated lost reply after ledger apply');
          }
          return result;
        };
        await expect(svc.mintNextEpoch()).rejects.toThrow(/lost reply/);
        ledger.post = realPost;
        const [open] = await sql<Array<{ epoch: number; closed: boolean; scheduled_amount: string }>>`
          SELECT epoch, closed, scheduled_amount FROM token.emission_epochs WHERE epoch = 1
        `;
        expect(open?.closed).toBe(false);

        const retried = await svc.mintNextEpoch();
        expect(retried.epoch).toBe(1);
        expect(formatAmount(retried.minted)).toBe(formatAmount(amt(open!.scheduled_amount)));
        expect(await sql`SELECT epoch FROM token.emission_epochs`).toHaveLength(2);
        expect(await ifc()).toBe(first.minted + retried.minted);
        expect(ledger.reconcile()).toEqual({ ok: true });
        await expect(svc.mintNextEpoch()).rejects.toMatchObject({ code: 'token.epoch_too_early' });
      });

      it('explicit epoch numbers behave as before: closed is epoch_closed; a skip-ahead is a NEW claim and is gated', async () => {
        const svc = gated();
        await svc.mintEpoch(0);
        await expect(svc.mintEpoch(0)).rejects.toMatchObject({ code: 'token.epoch_closed' });
        await expect(svc.mintEpoch(5)).rejects.toMatchObject({ code: 'token.epoch_too_early' });
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 5`).toHaveLength(0);
        await backdate('1 day');
        expect((await svc.mintEpoch(5)).epoch).toBe(5);
      });

      it('supply exhaustion is reported as such, not as "wait"', async () => {
        const svc = gated();
        await svc.mintNextEpoch();
        await expect(svc.mintEpoch(10_000_000)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
      });

      it('two concurrent mints of DIFFERENT new epochs: exactly one lands, the other is epoch_too_early', async () => {
        const a = gated();
        const b = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: DAY });
        await a.mintNextEpoch();
        await backdate('1 day');
        const results = await Promise.allSettled([a.mintEpoch(1), b.mintEpoch(2)]);
        const ok = results.filter((r) => r.status === 'fulfilled');
        const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(ok).toHaveLength(1);
        expect(bad).toHaveLength(1);
        expect(bad[0]!.reason).toMatchObject({ code: 'token.epoch_too_early' });
        expect(await sql`SELECT epoch FROM token.emission_epochs`).toHaveLength(2);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });

      it('two concurrent mintNextEpoch both aiming at the next epoch mint it once — no second epoch opens', async () => {
        const a = gated();
        const b = new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: DAY });
        const first = await a.mintNextEpoch();
        await backdate('1 day');
        const results = await Promise.allSettled([a.mintNextEpoch(), b.mintNextEpoch()]);
        const fulfilled = results.filter((r): r is PromiseFulfilledResult<{ epoch: number; minted: bigint }> => r.status === 'fulfilled');
        expect(fulfilled.length).toBeGreaterThanOrEqual(1);
        for (const r of results) {
          if (r.status === 'fulfilled') expect(r.value.epoch).toBe(1);
          else expect((r.reason as TokenError).code).toMatch(/^token\.(epoch_closed|epoch_too_early)$/);
        }
        const rows = await sql<Array<{ epoch: number }>>`SELECT epoch FROM token.emission_epochs ORDER BY epoch`;
        expect(rows.map((r) => r.epoch)).toEqual([0, 1]);
        expect(await ifc()).toBe(first.minted + fulfilled[0]!.value.minted);
      });

      it('a retuned reward does not bypass the gate or change the resumed amount', async () => {
        const svc = gated();
        await svc.mintNextEpoch();
        const other = new TokenService(sql, tokenLedgerOver(ledger), bus, {
          ...options,
          emissionEpochMs: DAY,
          emission: { ...DEFAULT_EMISSION_PARAMS, initialEpochReward: amt('1') },
        });
        await expect(other.mintNextEpoch()).rejects.toMatchObject({ code: 'token.epoch_too_early' });
      });
    });

    it('mintNextEpoch walks the sequence and nextEmissionEpoch advances', async () => {
      expect(await token.nextEmissionEpoch()).toBe(0);

      const first = await token.mintNextEpoch();
      expect(first.epoch).toBe(0);
      expect(first.minted).toBeGreaterThan(0n);
      expect(await token.nextEmissionEpoch()).toBe(1);

      const second = await token.mintNextEpoch();
      expect(second.epoch).toBe(1);
      expect(await token.nextEmissionEpoch()).toBe(2);

      const rows = await sql<Array<{ epoch: number }>>`SELECT epoch FROM token.emission_epochs ORDER BY epoch`;
      expect(rows.map((r) => r.epoch)).toEqual([0, 1]);
      expect(ledger.totalsByAsset().IFC).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('mintNextEpoch fails closed when the current epoch was already closed by mintEpoch', async () => {
      await token.mintEpoch(0);
      const next = await token.mintNextEpoch();
      expect(next.epoch).toBe(1);
      await expect(token.mintEpoch(1)).rejects.toMatchObject({ code: 'token.epoch_closed' });
    });

    it('resumes an open claim with the snapshotted reward after a crash mid-flight', async () => {
      const reward = DEFAULT_EMISSION_PARAMS.initialEpochReward;
      await sql`
        INSERT INTO token.emission_epochs (epoch, scheduled_amount, mined_amount, closed)
        VALUES (0, ${formatAmount(reward)}::numeric, ${formatAmount(reward)}::numeric, false)
      `;
      await ledger.post(recipes.mintEmission({ epoch: 0, assetId: 'IFC', amount: reward, destination: rewardsEngine('IFC') }));

      const resumed = await token.mintEpoch(0);
      expect(resumed.minted).toBe(reward);

      const rows = await sql<Array<{ closed: boolean; mined_amount: string; scheduled_amount: string }>>`
        SELECT closed, mined_amount, scheduled_amount FROM token.emission_epochs WHERE epoch = 0
      `;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.closed).toBe(true);
      expect(amt(rows[0]!.mined_amount)).toBe(reward);
      expect(amt(rows[0]!.scheduled_amount)).toBe(reward);
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe(formatAmount(reward));
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('open claim reserves supply so a concurrent epoch cannot under-book the ceiling', async () => {
      const reward = DEFAULT_EMISSION_PARAMS.initialEpochReward;
      await sql`
        INSERT INTO token.emission_epochs (epoch, scheduled_amount, mined_amount, closed)
        VALUES (0, ${formatAmount(reward)}::numeric, ${formatAmount(reward)}::numeric, false)
      `;

      const tight = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        emission: { ...DEFAULT_EMISSION_PARAMS, maxSupply: reward },
      });
      await expect(tight.mintEpoch(1)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
      expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 1`).toHaveLength(0);
    });

    it('keeps a mint that timed out after applying in the mined sum so the next epoch cannot pass maxSupply', async () => {
      const cap = amt('100');
      const tight = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        emission: { initialEpochReward: cap, halvingIntervalEpochs: 1000, maxSupply: cap },
      });

      const realPost = ledger.post.bind(ledger);
      ledger.post = async (tx) => {
        const result = await realPost(tx);
        const isMint = typeof tx === 'object' && tx !== null && 'reason' in tx && (tx as { reason?: string }).reason === 'token.emission';
        if (isMint) throw new Error('simulated timeout after ledger apply');
        return result;
      };

      await expect(tight.mintEpoch(0)).rejects.toThrow(/timeout after ledger apply/);

      const summed = await sql<Array<{ total: string }>>`
        SELECT COALESCE(SUM(mined_amount), 0) AS total FROM token.emission_epochs
      `;
      expect(formatAmount(amt(summed[0]!.total))).toBe('100');
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('100');

      ledger.post = realPost;
      await expect(tight.mintEpoch(1)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
      expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('100');
      expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 1`).toHaveLength(0);
    });

    it('keeps the claim on an unclassified structured server error', async () => {
      const tight = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        emission: { initialEpochReward: amt('100'), halvingIntervalEpochs: 1000, maxSupply: amt('100') },
      });
      const realPost = ledger.post.bind(ledger);
      ledger.post = async () => {
        throw new LedgerError('ledger returned an unexpected server failure', 'ledger.post_internal');
      };

      await expect(tight.mintEpoch(0)).rejects.toMatchObject({ code: 'ledger.post_internal' });
      const rows = await sql<Array<{ closed: boolean; mined_amount: string; scheduled_amount: string }>>`
        SELECT closed, mined_amount, scheduled_amount FROM token.emission_epochs WHERE epoch = 0
      `;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        closed: false,
        mined_amount: '100.000000000000000000',
        scheduled_amount: '100.000000000000000000',
      });

      ledger.post = realPost;
      const resumed = await tight.mintEpoch(0);
      expect(resumed.minted).toBe(amt('100'));
      expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = true`).toHaveLength(1);
    });

    it('keeps a mint claim after a typed pre-effect validation refusal', async () => {
      const tight = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        emission: { initialEpochReward: amt('100'), halvingIntervalEpochs: 1000, maxSupply: amt('100') },
      });
      const realPost = ledger.post.bind(ledger);
      ledger.post = async () => {
        throw new LedgerError('invalid ledger entry', 'ledger.invalid_entry');
      };

      await expect(tight.mintEpoch(0)).rejects.toMatchObject({ code: 'ledger.invalid_entry' });
      expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = false`).toHaveLength(1);

      ledger.post = realPost;
      const retry = await tight.mintEpoch(0);
      expect(retry.minted).toBe(amt('100'));
      expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = true`).toHaveLength(1);
    });

    it('absorbs one lost response inside the client: the retry replays the same key and the mint lands once', async () => {
      const cap = amt('100');
      const tight = new TokenService(
        sql,
        createLedgerClient('http://ledger.test', 'fixture-secret-for-token-recovery-test', undefined),
        bus,
        {
          ...options,
          emission: { initialEpochReward: cap, halvingIntervalEpochs: 1000, maxSupply: cap },
        },
      );
      const nativeFetch = globalThis.fetch;
      const keys: string[] = [];
      let requests = 0;
      globalThis.fetch = async (_input, init) => {
        requests += 1;
        const tx = await bookAtDoor(ledger, init);
        keys.push(tx.idempotencyKey);
        if (requests === 1) throw new TypeError('simulated socket close after commit');
        return new Response(JSON.stringify(doorReceipt(tx)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      try {
        const minted = await tight.mintEpoch(0);
        expect(minted.minted).toBe(cap);
        expect(requests).toBe(2);
        expect(new Set(keys)).toEqual(new Set(['token.emission:IFC:0']));
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = true`).toHaveLength(1);
        expect(await ledger.balance(rewardsEngine('IFC'))).toMatchObject({ amount: cap });
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        globalThis.fetch = nativeFetch;
      }
    });

    it('recovers a mint when the ledger commits and the HTTP response is lost on every attempt', async () => {
      const cap = amt('100');
      const tight = new TokenService(
        sql,
        createLedgerClient('http://ledger.test', 'fixture-secret-for-token-recovery-test', undefined),
        bus,
        {
          ...options,
          emission: { initialEpochReward: cap, halvingIntervalEpochs: 1000, maxSupply: cap },
        },
      );
      const nativeFetch = globalThis.fetch;
      let lostResponses = 3;
      globalThis.fetch = async (_input, init) => {
        const tx = await bookAtDoor(ledger, init);
        if (lostResponses > 0) {
          lostResponses -= 1;
          throw new TypeError('simulated socket close after commit');
        }
        return new Response(JSON.stringify(doorReceipt(tx)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      try {
        await expect(tight.mintEpoch(0)).rejects.toThrow(/socket close after commit/);
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = false`).toHaveLength(1);
        expect(await ledger.balance(rewardsEngine('IFC'))).toMatchObject({ amount: cap });

        const recovered = await tight.mintEpoch(0);
        expect(recovered.minted).toBe(cap);
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = true`).toHaveLength(1);
        expect(await ledger.balance(rewardsEngine('IFC'))).toMatchObject({ amount: cap });
      } finally {
        globalThis.fetch = nativeFetch;
      }
    });

    it('keeps committed emission reserved when a later retry is rejected before ledger idempotency lookup', async () => {
      const cap = amt('100');
      const tight = new TokenService(
        sql,
        createLedgerClient('http://ledger.test', 'fixture-secret-for-token-recovery-test', undefined),
        bus,
        {
          ...options,
          emission: { initialEpochReward: cap, halvingIntervalEpochs: 1000, maxSupply: cap },
        },
      );
      const nativeFetch = globalThis.fetch;
      let requestCount = 0;
      let unauthenticatedRetry = true;
      globalThis.fetch = async (_input, init) => {
        requestCount += 1;
        if (unauthenticatedRetry && requestCount === 4) {
          return new Response(JSON.stringify({ message: 'missing service identity', code: 'ledger.unauthenticated' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }

        const tx = await bookAtDoor(ledger, init);
        if (requestCount <= 3) throw new TypeError('simulated socket close after commit');
        return new Response(JSON.stringify(doorReceipt(tx)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      try {
        await expect(tight.mintEpoch(0)).rejects.toThrow(/socket close after commit/);
        await expect(tight.mintEpoch(0)).rejects.toMatchObject({ code: 'ledger.unauthenticated' });
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = false`).toHaveLength(1);
        expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('100');

        await expect(tight.mintEpoch(1)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
        expect(requestCount).toBe(4);

        unauthenticatedRetry = false;
        const recovered = await tight.mintEpoch(0);
        expect(recovered.minted).toBe(cap);
        expect(await sql`SELECT epoch FROM token.emission_epochs WHERE epoch = 0 AND closed = true`).toHaveLength(1);
        await expect(tight.mintEpoch(1)).rejects.toMatchObject({ code: 'token.supply_exhausted' });
        expect(requestCount).toBe(5);
        expect(formatAmount((await ledger.balance(rewardsEngine('IFC'))).amount)).toBe('100');
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        globalThis.fetch = nativeFetch;
      }
    });
  });

  describe('governance — proposals and IFC-weighted voting', () => {
    const now = new Date('2026-07-15T12:00:00.000Z');
    const opensAt = new Date('2026-07-15T00:00:00.000Z');
    const closesAt = new Date('2026-07-22T00:00:00.000Z');

    let proposalHandle = 0;
    const propose = (service: TokenService, input: Omit<Parameters<TokenService['createProposal']>[0], 'handle'> & { handle?: string }) => {
      proposalHandle += 1;
      return service.createProposal({ ...input, handle: input.handle ?? `ballot-${proposalHandle}` });
    };
    beforeEach(async () => {
      proposalHandle = 0;
      await sql`
        UPDATE token.governance_proposer
           SET kind = 'stake',
               min_stake = '1000'::numeric,
               accounts = NULL,
               period_limit = 100,
               period_ms = ${7 * 86_400_000}
         WHERE id = true
      `;
    });

    it('lets a staked-tier holder open a proposal', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const proposal = await propose(token, {
        kind: 'fee_param',
        body: { buybackBps: 1500 },
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });

      expect(proposal.status).toBe('open');
      expect(proposal.kind).toBe('fee_param');
      expect(proposal.body).toMatchObject({ buybackBps: 1500 });
    });

    // Catches: anyone signed in, or an author, cancelling a vote others opened; no other kept test cancels a proposal.
    it('lets only a moderator, admin or controller cancel a proposal', async () => {
      await sql`TRUNCATE token.governance_roles, token.governance_role_moves`;
      const proposal = await propose(token, {
        kind: 'listing',
        body: { symbol: 'X' },
        createdBy: USER_A,
        asAdmin: true,
        opensAt,
        closesAt,
        now,
      });
      const cancel = () => token.cancelProposal({ proposalId: proposal.id, reason: 'TEST opened by mistake', actorId: USER_B, now });
      const give = (role: 'author' | 'moderator', expectedRevision: number) =>
        token.setGovernanceRole({ userId: USER_B, role, expectedRevision, actorId: 'TEST-founder-a', approverId: 'TEST-founder-b' });
      await expect(cancel()).rejects.toMatchObject({ code: 'token.permission_denied' });
      await give('author', 0);
      await expect(cancel()).rejects.toMatchObject({ code: 'token.permission_denied' });
      await give('moderator', 1);
      expect((await cancel()).status).toBe('cancelled');
    });

    it('refuses a zero-stake non-admin proposal', async () => {
      await expect(
        propose(token, {
          kind: 'listing',
          body: { symbol: 'X' },
          createdBy: USER_A,
          opensAt,
          closesAt,
          now,
        }),
      ).rejects.toMatchObject({ code: 'token.proposal_not_allowed' });
    });

    it('refuses a stake just below the Initiate threshold', async () => {
      await fund(USER_A, '999');
      await token.stake({ userId: USER_A, amount: amt('999'), tier: 'flex', stakeId: crypto.randomUUID() });
      await expect(
        propose(token, {
          kind: 'listing',
          body: { symbol: 'X' },
          createdBy: USER_A,
          opensAt,
          closesAt,
          now,
        }),
      ).rejects.toMatchObject({ code: 'token.proposal_not_allowed' });
    });

    it('refuses a proposal window that does not close after it opens', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await expect(
        propose(token, {
          kind: 'fee_param',
          body: {},
          createdBy: USER_A,
          opensAt: closesAt,
          closesAt: opensAt,
          now,
        }),
      ).rejects.toMatchObject({ code: 'token.proposal_window' });
    });

    it('allows a vote AT opensAt and refuses AT closesAt (half-open window)', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'curriculum',
        body: {},
        createdBy: USER_A,
        opensAt,
        closesAt,
        now: opensAt,
      });

      const atOpen = await token.castVote({
        signature: TEST_VOTE_SIGNATURE,
        proposalId: proposal.id,
        userId: USER_A,
        choice: 'for',
        now: opensAt,
      });
      expect(formatAmount(atOpen.weight)).toBe('1000');

      await fund(USER_B, '1000');
      await token.stake({ userId: USER_B, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_B, choice: 'against', now: closesAt }),
      ).rejects.toMatchObject({ code: 'token.proposal_window' });
    });

    it('survives concurrent double-votes — one ballot, one success', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'listing',
        body: {},
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });

      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          token
            .castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now })
            .then(() => 'ok' as const)
            .catch((err: { code?: string }) => (err?.code === 'token.already_voted' ? 'voted' : 'other')),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      expect(results.filter((r) => r === 'voted')).toHaveLength(7);
      const detail = await token.getProposal(proposal.id);
      expect(detail.tally.voterCount).toBe(1);
    });

    it('lets admin open a proposal without stake', async () => {
      const proposal = await propose(token, {
        kind: 'grant',
        body: { amount: '1' },
        createdBy: USER_A,
        asAdmin: true,
        opensAt,
        closesAt,
        now,
      });
      expect(proposal.status).toBe('open');
    });

    it('snapshots stakeOf as vote weight and tallies by choice', async () => {
      await fund(USER_A, '5000');
      await fund(USER_B, '2000');
      await token.stake({ userId: USER_A, amount: amt('5000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('2000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const proposal = await propose(token, {
        kind: 'curriculum',
        body: { title: 'Core path' },
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });

      const aVote = await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });
      const bVote = await token.castVote({
        signature: TEST_VOTE_SIGNATURE,
        proposalId: proposal.id,
        userId: USER_B,
        choice: 'against',
        now,
      });

      expect(formatAmount(aVote.weight)).toBe('5000');
      expect(formatAmount(bVote.weight)).toBe('2000');

      await token.unstake((await sql<Array<{ id: string }>>`SELECT id FROM token.stakes WHERE user_id = ${USER_A} LIMIT 1`)[0]!.id);
      expect(formatAmount(await token.stakeOf(USER_A))).toBe('0');

      const detail = await token.getProposal(proposal.id);
      expect(formatAmount(detail.tally.forWeight)).toBe('5000');
      expect(formatAmount(detail.tally.againstWeight)).toBe('2000');
      expect(formatAmount(detail.tally.totalWeight)).toBe('7000');
      expect(detail.tally.voterCount).toBe(2);
    });

    describe('tally fold', () => {
      it('accumulates weight across repeated rows for a choice', () => {
        const tally = foldTally([
          { choice: 'for', weight: '100', n: '1' },
          { choice: 'for', weight: '250', n: '2' },
          { choice: 'against', weight: '30', n: '1' },
          { choice: 'against', weight: '70', n: '3' },
          { choice: 'abstain', weight: '5', n: '1' },
          { choice: 'abstain', weight: '15', n: '1' },
        ]);

        expect(formatAmount(tally.forWeight)).toBe('350');
        expect(formatAmount(tally.againstWeight)).toBe('100');
        expect(formatAmount(tally.abstainWeight)).toBe('20');
        expect(tally.voterCount).toBe(9);
      });

      it('counts weight and voters by the same rule', () => {
        const rows = [
          { choice: 'for' as const, weight: '10', n: '1' },
          { choice: 'for' as const, weight: '10', n: '1' },
        ];
        const tally = foldTally(rows);

        expect(tally.voterCount).toBe(2);
        expect(formatAmount(tally.forWeight)).toBe('20');
      });

      it('is empty for no votes', () => {
        const tally = foldTally([]);
        expect(formatAmount(tally.forWeight)).toBe('0');
        expect(tally.voterCount).toBe(0);
      });
    });

    it('refuses a second ballot from the same user', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'listing',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });

      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });
      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'against', now }),
      ).rejects.toMatchObject({
        code: 'token.already_voted',
      });
    });

    it('refuses a vote with zero stake', async () => {
      const proposal = await propose(token, {
        kind: 'grant',
        createdBy: USER_A,
        asAdmin: true,
        opensAt,
        closesAt,
        now,
      });

      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_B, choice: 'for', now }),
      ).rejects.toMatchObject({
        code: 'token.no_voting_weight',
      });
    });

    it('refuses votes outside the window or on a non-open proposal', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const future = await propose(token, {
        kind: 'listing',
        createdBy: USER_A,
        opensAt: new Date('2026-08-01T00:00:00.000Z'),
        closesAt: new Date('2026-08-08T00:00:00.000Z'),
        now,
      });
      expect(future.status).toBe('draft');
      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: future.id, userId: USER_A, choice: 'for', now }),
      ).rejects.toMatchObject({
        code: 'token.proposal_not_open',
      });

      const open = await propose(token, {
        kind: 'listing',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      const afterClose = new Date('2026-07-23T00:00:00.000Z');
      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: open.id, userId: USER_A, choice: 'for', now: afterClose }),
      ).rejects.toMatchObject({
        code: 'token.proposal_window',
      });
    });

    it('draft stays terminal after opensAt — no silent open, no vote (socket honesty)', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const draft = await propose(token, {
        kind: 'fee_param',
        body: { buybackBps: 1200 },
        createdBy: USER_A,
        opensAt: new Date('2026-08-01T00:00:00.000Z'),
        closesAt: new Date('2026-08-15T00:00:00.000Z'),
        now,
      });
      expect(draft.status).toBe('draft');

      const afterOpen = new Date('2026-08-05T12:00:00.000Z');
      const reloaded = await token.getProposal(draft.id);
      expect(reloaded?.status).toBe('draft');
      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: draft.id, userId: USER_A, choice: 'for', now: afterOpen }),
      ).rejects.toMatchObject({
        code: 'token.proposal_not_open',
      });

      const listed = await token.listProposals({ status: 'draft', limit: 50 });
      expect(listed.some((p) => p.id === draft.id)).toBe(true);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses to vote on a proposal that does not exist, rather than recording a ballot against nothing', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const missing = '00000000-0000-4000-8000-0000000000ff';

      await expect(
        token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: missing, userId: USER_A, choice: 'for', now }),
      ).rejects.toMatchObject({
        code: 'token.proposal_not_found',
      });

      const votes = await sql`SELECT id FROM token.governance_votes`;
      expect(votes).toHaveLength(0);
    });

    it('reports an unknown proposal rather than an empty tally', async () => {
      await expect(token.getProposal('00000000-0000-4000-8000-0000000000fe')).rejects.toMatchObject({
        code: 'token.proposal_not_found',
      });
    });

    it('lists proposals filtered by status and kind', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      await propose(token, { kind: 'listing', createdBy: USER_A, opensAt, closesAt, now });
      await propose(token, { kind: 'grant', createdBy: USER_A, opensAt, closesAt, now });
      await propose(token, {
        kind: 'listing',
        createdBy: USER_A,
        opensAt: new Date('2026-08-01T00:00:00.000Z'),
        closesAt: new Date('2026-08-08T00:00:00.000Z'),
        now,
      });

      const open = await token.listProposals({ status: 'open', limit: 50 });
      expect(open).toHaveLength(2);
      const listings = await token.listProposals({ kind: 'listing', limit: 50 });
      expect(listings).toHaveLength(2);
      const openListings = await token.listProposals({ status: 'open', kind: 'listing', limit: 50 });
      expect(openListings).toHaveLength(1);
    });

    it('refuses listProposals without limit — never invents 50', async () => {
      await expect(token.listProposals()).rejects.toMatchObject({ code: 'token.proposal_list_limit_unset' });
      await expect(token.listProposals({})).rejects.toMatchObject({ code: 'token.proposal_list_limit_unset' });
      await expect(token.listProposals({ status: 'open' })).rejects.toMatchObject({ code: 'token.proposal_list_limit_unset' });
      expect(assertProposalListLimit(50)).toBe(50);
      expect(await token.listProposals({ limit: 50 })).toEqual([]);
    });

    it('moves no ledger value when proposing or voting', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const availableBefore = await balanceOf(USER_A);
      const stakedBefore = await stakedOf(USER_A);

      const proposal = await propose(token, {
        kind: 'fee_param',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'abstain', now });

      expect(await balanceOf(USER_A)).toBe(availableBefore);
      expect(await stakedOf(USER_A)).toBe(stakedBefore);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('close writes passed when quorum and for-threshold hold', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'fee_param',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });

      const closed = await token.closeProposal({
        proposalId: proposal.id,
        now: closesAt,
      });
      expect(closed.status).toBe('passed');
      expect(closed.execute).toBeNull();
      expect((await token.getProposal(proposal.id)).status).toBe('passed');
    });

    it('close writes rejected when against wins', async () => {
      await fund(USER_A, '400');
      await fund(USER_B, '600');
      await token.stake({ userId: USER_A, amount: amt('400'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('600'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'curriculum',
        createdBy: USER_A,
        asAdmin: true,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_B, choice: 'against', now });

      const closed = await token.closeProposal({ proposalId: proposal.id, now: closesAt });
      expect(closed.status).toBe('rejected');
    });

    it('close writes rejected when quorum fails even if every ballot is for', async () => {
      await fund(USER_A, '1000');
      await fund(USER_B, '99');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      await token.stake({ userId: USER_B, amount: amt('99'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'fee_param',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_B, choice: 'for', now });

      const closed = await token.closeProposal({ proposalId: proposal.id, now: closesAt });
      expect(closed.status).toBe('rejected');
    });

    it('closes against the stake snapshotted on the ballot, not live pots', async () => {
      await fund(USER_A, '100');
      await fund(USER_B, '10000');
      await token.stake({ userId: USER_A, amount: amt('100'), tier: 'flex', stakeId: crypto.randomUUID() });
      const bStake = await token.stake({ userId: USER_B, amount: amt('10000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const missed = await propose(token, {
        kind: 'fee_param',
        createdBy: USER_A,
        asAdmin: true,
        opensAt,
        closesAt,
        now,
      });
      const smallVote = await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: missed.id, userId: USER_A, choice: 'for', now });
      expect(formatAmount(smallVote.weight)).toBe('100');

      await token.unstake(bStake.id);
      expect(formatAmount(await token.stakeOf(USER_B))).toBe('0');
      const kept = await token.getProposal(missed.id);
      expect(formatAmount(kept.tally.forWeight)).toBe('100');
      const snap = await sql<Array<{ eligible_stake: string }>>`
        SELECT eligible_stake FROM token.governance_votes WHERE proposal_id = ${missed.id}
      `;
      expect(formatAmount(amt(snap[0]!.eligible_stake))).toBe('10100');

      const shrunk = await token.closeProposal({ proposalId: missed.id, now: closesAt });
      expect(shrunk.status).toBe('rejected');
      expect(formatAmount(shrunk.tally.forWeight)).toBe('100');

      await token.unstake((await sql<Array<{ id: string }>>`SELECT id FROM token.stakes WHERE user_id = ${USER_A}`)[0]!.id);
      await fund(USER_C, '1000');
      await token.stake({ userId: USER_C, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const held = await propose(token, {
        kind: 'curriculum',
        createdBy: USER_C,
        opensAt,
        closesAt,
        now,
      });
      const heldVote = await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: held.id, userId: USER_C, choice: 'for', now });
      expect(formatAmount(heldVote.weight)).toBe('1000');
      await token.stake({ userId: USER_B, amount: amt('10000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const heldSnap = await sql<Array<{ eligible_stake: string }>>`
        SELECT eligible_stake FROM token.governance_votes WHERE proposal_id = ${held.id}
      `;
      expect(formatAmount(amt(heldSnap[0]!.eligible_stake))).toBe('1000');

      const inflated = await token.closeProposal({ proposalId: held.id, now: closesAt });
      expect(inflated.status).toBe('passed');
      expect(formatAmount(inflated.tally.forWeight)).toBe('1000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses close when quorum/threshold env is blank — never invents a bar', async () => {
      const unset = new TokenService(sql, tokenLedgerOver(ledger), bus, {
        ...options,
        governanceQuorumBps: undefined,
        governanceThresholdBps: undefined,
      });
      await fund(USER_A, '1000');
      await unset.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(unset, {
        kind: 'fee_param',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await unset.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });

      await expect(unset.closeProposal({ proposalId: proposal.id, now: closesAt })).rejects.toMatchObject({
        code: 'token.governance_quorum_unset',
      });
      expect((await unset.getProposal(proposal.id)).status).toBe('open');
    });

    it('grant close writes passed|rejected and names execute unwired — no value moved', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const availableBefore = await balanceOf(USER_A);
      const stakedBefore = await stakedOf(USER_A);
      const postsBefore = ledger.journal().length;

      const proposal = await propose(token, {
        kind: 'grant',
        body: { amount: '999' },
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });

      const closed = await token.closeProposal({ proposalId: proposal.id, now: closesAt });
      expect(closed.status).toBe('passed');
      expect(closed.execute).toBe('token.governance_execute_unwired');
      expect(await balanceOf(USER_A)).toBe(availableBefore);
      expect(await stakedOf(USER_A)).toBe(stakedBefore);
      expect(ledger.journal().length).toBe(postsBefore);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('listing close names execute unwired and does not open a market', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'listing',
        body: { symbol: 'X' },
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });
      const closed = await token.closeProposal({ proposalId: proposal.id, now: closesAt });
      expect(closed.status).toBe('passed');
      expect(closed.execute).toBe('token.governance_execute_unwired');
    });

    it('refuses closeProposal when an active row disagrees with the ledger pot', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'fee_param',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });

      await sql`UPDATE token.stakes SET amount = ${'10000'}::numeric WHERE id = ${stake.id}`;

      await expect(token.closeProposal({ proposalId: proposal.id, now: closesAt })).rejects.toMatchObject({
        code: 'token.stake_ledger_mismatch',
      });
      expect((await token.getProposal(proposal.id)).status).toBe('open');
      expect(await stakedOf(USER_A)).toBe('1000');
    });

    it('refuses close before the window ends, and refuses a second close', async () => {
      await fund(USER_A, '1000');
      await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });
      const proposal = await propose(token, {
        kind: 'fee_param',
        createdBy: USER_A,
        opensAt,
        closesAt,
        now,
      });
      await token.castVote({ signature: TEST_VOTE_SIGNATURE, proposalId: proposal.id, userId: USER_A, choice: 'for', now });

      await expect(token.closeProposal({ proposalId: proposal.id, now })).rejects.toMatchObject({
        code: 'token.proposal_window',
      });
      expect((await token.getProposal(proposal.id)).status).toBe('open');

      await token.closeProposal({ proposalId: proposal.id, now: closesAt });
      await expect(token.closeProposal({ proposalId: proposal.id, now: closesAt })).rejects.toMatchObject({
        code: 'token.proposal_not_open',
      });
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

    it('holds no numeric balance column of its own', async () => {
      await fund(USER_A, '1000');
      const stake = await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: crypto.randomUUID() });

      const before = await sql<Array<{ amount: string }>>`SELECT amount FROM token.stakes WHERE id = ${stake.id}`;
      await accrueFees('trade', '500');
      await token.distributeRevenue({ windowId: 'w-immutable', sources: [{ module: 'trade', amount: amt('500') }] });
      const after = await sql<Array<{ amount: string }>>`SELECT amount FROM token.stakes WHERE id = ${stake.id}`;

      expect(after[0]!.amount).toBe(before[0]!.amount);
      expect(await balanceOf(USER_A)).toBe('500');
    });
  });
});
