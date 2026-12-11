import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, LedgerError, InsufficientFundsError, stampPostAttempts, formatAmount, parseAmount as amt, recipes, burnAccount, rewardsEngine, userAvailable, type MemoryLedgerBook, type LedgerTx } from '@intafaced/ledger-client';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient, tokenLedgerOver } from './ledger-client.js';
import { TokenService } from './token-service.js';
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




    it('never records a stake the ledger did not fund', async () => {
      await fund(USER_A, '50');
      await expect(token.stake({ userId: USER_A, amount: amt('999'), tier: 'm3', stakeId: crypto.randomUUID() })).rejects.toThrow();

      const staked = await token.stakeOf(USER_A);
      expect(formatAmount(staked)).toBe('0');
      expect(await stakedOf(USER_A)).toBe('0');
    });





  });

  describe('unstaking and lock enforcement', () => {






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


  describe('buyback and burn', () => {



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




  });

  describe('buyback window claim (irreversible-leg ordering)', () => {
    async function fundRewards(amount: string, windowId: string) {
      await accrueFees('trade', amount);
      await token.distributeRevenue({ windowId, sources: [{ module: 'trade', amount: amt(amount) }] });
    }

    const JULY = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-08-01T00:00:00Z') };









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




    /**
     * ═══════════════════════════════════════════════════════════════════════
     * THE MINT CEILING WAS MEASURED AGAINST A PLAN THAT CAN BE EDITED
     * ═══════════════════════════════════════════════════════════════════════
     *
     * `token.supply_exhausted` is the only thing between a mis-tuned curve and
     * permanent supply inflation, and it had NO test naming it — the one case
     * above asserted `TokenError` and nothing more, and it only ever reached the
     * schedule-exhausted branch.
     *
     * The cap branch was worse than untested. It compares
     * `cumulativeEmission(epoch, params)` — what the CURVE says should have been
     * emitted — against `params.maxSupply`. Both live in `token_params`, which
     * §4.3 hands to governance on purpose and which the README's kill-switch
     * argument assumes can be retuned. Lower the curve after minting under a
     * generous one and the cumulative recomputes small, the cap passes, and more
     * supply is created on top of what is already out. Nothing looked at what had
     * actually been minted.
     */

    describe('with a deployment running its own symbol', () => {
      const withSymbol = () => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, assetId: 'TST' });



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



      it('rejects a bad length at construction', () => {
        expect(() => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: -1 })).toThrow(/emissionEpochMs/);
        expect(() => new TokenService(sql, tokenLedgerOver(ledger), bus, { ...options, emissionEpochMs: 1.5 })).toThrow(/emissionEpochMs/);
      });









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



    it('keeps committed emission reserved when a later retry is rejected before ledger idempotency lookup', async () => {
      const cap = amt('100');
      const tight = new TokenService(sql, createLedgerClient('http://ledger.test', 'fixture-secret-for-token-recovery-test'), bus, {
        ...options,
        emission: { initialEpochReward: cap, halvingIntervalEpochs: 1000, maxSupply: cap },
      });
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

  });

  describe('doctrine §0.6 — no balance outside the ledger', () => {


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


  });
});
