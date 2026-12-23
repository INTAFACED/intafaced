import type { Sql } from 'postgres';
import { jsonValueSchema, type JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { transaction, type Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';
import { formatAmount, parseAmount, tokenStakeAccount, MoneyError, type Amount, refusedWith } from '@intafaced/ledger-client';
import {
  STAKE_TIERS,
  accessTierFor,
  feeDiscountBps,
  isUnlocked,
  feeDiscountScheduleBlank,
  feeDiscountScheduleVersion,
  parseFeeDiscountSchedule,
  publishableFeeDiscountSchedule,
  unlockDate,
  type FeeDiscountSchedule,
  type PublishedFeeDiscountSchedule,
  type StakeTier,
} from './economics/staking.js';
import { withMoneySpan } from './tracing.js';
import type { TokenLedger } from './ledger-client.js';

export class TokenError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'token.stake_not_found'
      | 'token.stake_locked'
      | 'token.stake_closed'
      | 'token.stake_conflict'
      | 'token.stake_id_required'
      | 'token.stake_claim_missing'
      | 'token.stake_ledger_mismatch'
      | 'token.params_missing'
      | 'token.params_invalid'
      | 'token.params_unset'
      | 'token.fee_discount_stale'
      | 'token.fee_discount_invalid'
      | 'token.stakes_list_limit_unset',
    readonly config?: string,
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

export function assertStakesListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new TokenError('Stake list limit is unset', 'token.stakes_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new TokenError('Stake list limit is unset', 'token.stakes_list_limit_unset');
  }
  return Math.min(200, n);
}

export interface TokenServiceOptions {
  assetId?: string;
  feeScheduleTtlMs?: number;
}

export interface StakeRecord {
  id: string;
  userId: string;
  amount: Amount;
  tier: StakeTier;
  startedAt: Date;
  unlocksAt: Date | null;
  status: 'pending' | 'active' | 'unstaking' | 'closed';
}

async function readFeeDiscountRow(sql: Queryable, opts: { forUpdate?: boolean } = {}): Promise<unknown> {
  const rows = opts.forUpdate
    ? await sql<Array<{ fee_discount_schedule: unknown }>>`SELECT fee_discount_schedule FROM token.token_params WHERE id = true FOR UPDATE`
    : await sql<Array<{ fee_discount_schedule: unknown }>>`SELECT fee_discount_schedule FROM token.token_params WHERE id = true`;
  if (rows.length === 0) throw new TokenError('token_params singleton row is missing — run migrations', 'token.params_missing');
  return rows[0]!.fee_discount_schedule;
}

export function feeDiscountLadderToPublish(raw: unknown): PublishedFeeDiscountSchedule {
  try {
    return publishableFeeDiscountSchedule(raw);
  } catch (err) {
    if (err instanceof RangeError || err instanceof MoneyError) throw new TokenError(err.message, 'token.fee_discount_invalid');
    throw err;
  }
}

function throwParamsUnset(config: string): never {
  throw new TokenError(`${config} is unset`, 'token.params_unset', config);
}

export class TokenService {
  private readonly assetId: string;
  private readonly feeScheduleTtlMs: number;
  private feeScheduleCache: { schedule: FeeDiscountSchedule; loadedAt: number } | null = null;
  private feeScheduleGeneration = 0;

  constructor(
    private readonly sql: Sql,
    private readonly ledger: TokenLedger,
    private readonly bus: EventBus,
    options: TokenServiceOptions,
  ) {
    this.assetId = options.assetId ?? 'IFC';
    this.feeScheduleTtlMs = options.feeScheduleTtlMs ?? 60_000;
  }

  async stake(input: { userId: string; amount: Amount; tier: StakeTier; stakeId: string }): Promise<StakeRecord> {
    const stakeId = input.stakeId?.trim() ?? '';
    if (!stakeId) {
      throw new TokenError('stakeId is required; a stake does not mint one', 'token.stake_id_required');
    }

    return withMoneySpan(
      'token.stake',
      { operation: 'stake', userId: input.userId, amount: formatAmount(input.amount), tier: input.tier },
      async () => {
        const startedAt = new Date();
        const unlocksAt = unlockDate(input.tier, startedAt);

        const { fresh, ...claimed } = await this.claimStakePending({
          stakeId,
          userId: input.userId,
          amount: input.amount,
          tier: input.tier,
          startedAt,
          unlocksAt,
        });

        if (claimed.status === 'active' || claimed.status === 'unstaking' || claimed.status === 'closed') {
          return claimed;
        }

        try {
          await this.ledger.postRecipe({
            recipe: 'stake',
            input: {
              stakeId: claimed.id,
              userId: claimed.userId,
              assetId: this.assetId,
              amount: formatAmount(claimed.amount),
              tier: claimed.tier,
            },
          });
        } catch (err) {
          if (fresh && refusedWith(err, ['ledger.insufficient_funds'])) {
            await this.sql`
              DELETE FROM token.stakes WHERE id = ${claimed.id} AND status = 'pending'
            `;
          }
          throw err;
        }

        const activated = await this.sql<
          Array<{
            id: string;
            user_id: string;
            amount: string;
            tier: StakeTier;
            started_at: Date;
            unlocks_at: Date | null;
            status: string;
          }>
        >`
          UPDATE token.stakes SET status = 'active' WHERE id = ${claimed.id} AND status = 'pending'
          RETURNING id, user_id, amount, tier, started_at, unlocks_at, status
        `;

        if (!activated[0]) {
          const existing = await this.getStake(claimed.id);
          if (existing && (existing.status === 'active' || existing.status === 'unstaking' || existing.status === 'closed')) {
            return existing;
          }
          throw new TokenError(
            `Stake claim ${claimed.id} vanished after the ledger post — principal may still be in the stake account; retry the same stakeId or reconcile, do not invent a new claim`,
            'token.stake_claim_missing',
          );
        }

        const row = activated[0];

        await this.bus.publish(
          'stakeCreated',
          {
            stakeId: row.id,
            userId: row.user_id,
            amount: formatAmount(parseAmount(row.amount)),
            tier: row.tier,
            unlocksAt: row.unlocks_at?.toISOString() ?? null,
          },
          { idempotencyKey: `token.stake:${row.id}` },
        );

        return {
          id: row.id,
          userId: row.user_id,
          amount: parseAmount(row.amount),
          tier: row.tier,
          startedAt: row.started_at,
          unlocksAt: row.unlocks_at,
          status: 'active' as const,
        };
      },
    );
  }

  private async claimStakePending(input: {
    stakeId: string;
    userId: string;
    amount: Amount;
    tier: StakeTier;
    startedAt: Date;
    unlocksAt: Date | null;
  }): Promise<StakeRecord & { fresh: boolean }> {
    const inserted = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, started_at, unlocks_at, status)
      VALUES (
        ${input.stakeId}, ${input.userId}, ${formatAmount(input.amount)}::numeric, ${input.tier},
        ${STAKE_TIERS[input.tier].multiplierBps}, ${input.startedAt}, ${input.unlocksAt}, 'pending'
      )
      ON CONFLICT (id) DO NOTHING
      RETURNING id, user_id, amount, tier, started_at, unlocks_at, status
    `;
    if (inserted[0]) {
      const row = inserted[0];
      return {
        id: row.id,
        userId: row.user_id,
        amount: parseAmount(row.amount),
        tier: row.tier,
        startedAt: row.started_at,
        unlocksAt: row.unlocks_at,
        status: row.status as StakeRecord['status'],
        fresh: true,
      };
    }

    const rows = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      SELECT id, user_id, amount, tier, started_at, unlocks_at, status
        FROM token.stakes WHERE id = ${input.stakeId} FOR UPDATE
    `;
    const existing = rows[0];
    if (!existing) {
      throw new TokenError(`Stake ${input.stakeId} disappeared after conflict`, 'token.stake_not_found');
    }

    const amount = parseAmount(existing.amount);
    const mismatch = existing.user_id !== input.userId || amount !== input.amount || existing.tier !== input.tier;
    if (mismatch) {
      throw new TokenError(
        `Stake ${input.stakeId} was already claimed as ${formatAmount(amount)} ${existing.tier} by ${existing.user_id}`,
        'token.stake_conflict',
      );
    }

    return {
      id: existing.id,
      userId: existing.user_id,
      amount,
      tier: existing.tier,
      startedAt: existing.started_at,
      unlocksAt: existing.unlocks_at,
      status: existing.status as StakeRecord['status'],
      fresh: false,
    };
  }

  async unstake(stakeId: string, now: Date = new Date()): Promise<StakeRecord> {
    return withMoneySpan('token.unstake', { operation: 'unstake' }, async () => this.unstakeInner(stakeId, now));
  }

  private async unstakeInner(stakeId: string, now: Date): Promise<StakeRecord> {
    const claimed = await transaction(
      this.sql,
      async (tx) => {
        const rows = await tx<
          Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
        >`
          SELECT id, user_id, amount, tier, started_at, unlocks_at, status
            FROM token.stakes WHERE id = ${stakeId} FOR UPDATE
        `;

        const row = rows[0];
        if (!row) throw new TokenError(`Stake ${stakeId} not found`, 'token.stake_not_found');
        if (row.status === 'closed') throw new TokenError('Stake is already closed', 'token.stake_closed');
        if (row.status === 'pending') {
          throw new TokenError('Stake is still pending funding — cannot unstake', 'token.stake_locked');
        }
        if (row.status !== 'active' && row.status !== 'unstaking') {
          throw new TokenError(`Stake is not unstakable (status=${row.status})`, 'token.stake_closed');
        }

        if (row.status === 'active' && !isUnlocked(row.tier, row.started_at, now)) {
          throw new TokenError(`Stake is locked until ${row.unlocks_at?.toISOString() ?? 'unlock'} (${row.tier})`, 'token.stake_locked');
        }

        const recorded = parseAmount(row.amount);
        const book = (await this.ledger.balance(tokenStakeAccount(row.user_id, this.assetId, row.id))).amount;
        const retryingCommittedUnstake = row.status === 'unstaking' && book === 0n;
        if (book !== recorded && !retryingCommittedUnstake) {
          throw new TokenError(
            `Stake ${row.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
            'token.stake_ledger_mismatch',
          );
        }

        if (row.status === 'active') {
          await tx`UPDATE token.stakes SET status = 'unstaking' WHERE id = ${stakeId} AND status = 'active'`;
        }

        return {
          id: stakeId,
          userId: row.user_id,
          amount: parseAmount(row.amount),
          tier: row.tier,
          startedAt: row.started_at,
          unlocksAt: row.unlocks_at,
        };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );

    await this.ledger.postRecipe({
      recipe: 'unstake',
      input: {
        stakeId: claimed.id,
        userId: claimed.userId,
        assetId: this.assetId,
        amount: formatAmount(claimed.amount),
        tier: claimed.tier,
      },
    });

    const closed = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      UPDATE token.stakes
         SET status = 'closed'
       WHERE id = ${claimed.id} AND status = 'unstaking'
   RETURNING id, user_id, amount, tier, started_at, unlocks_at, status
    `;

    if (closed.length === 0) {
      throw new TokenError('Stake is already closed', 'token.stake_closed');
    }

    const done = closed[0]!;
    return {
      id: done.id,
      userId: done.user_id,
      amount: parseAmount(done.amount),
      tier: done.tier,
      startedAt: done.started_at,
      unlocksAt: done.unlocks_at,
      status: 'closed' as const,
    };
  }

  async stakeOf(userId: string): Promise<Amount> {
    return this.stakeOfOn(this.sql, userId);
  }

  private async stakeOfOn(sql: Sql, userId: string): Promise<Amount> {
    const rows = await sql<Array<{ id: string; amount: string }>>`
      SELECT id, amount FROM token.stakes WHERE user_id = ${userId} AND status = 'active' ORDER BY id
    `;
    let total: Amount = 0n;
    for (const row of rows) {
      const recorded = parseAmount(row.amount);
      const book = (await this.ledger.balance(tokenStakeAccount(userId, this.assetId, row.id))).amount;
      if (book !== recorded) {
        throw new TokenError(
          `Stake ${row.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
          'token.stake_ledger_mismatch',
        );
      }
      total += book;
    }
    return total;
  }

  async getStake(stakeId: string): Promise<StakeRecord | null> {
    const rows = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      SELECT id, user_id, amount, tier, started_at, unlocks_at, status
        FROM token.stakes WHERE id = ${stakeId}
    `;
    const row = rows[0];
    if (!row) return null;
    if (row.status !== 'active' && row.status !== 'unstaking' && row.status !== 'closed' && row.status !== 'pending') {
      return null;
    }
    return {
      id: row.id,
      userId: row.user_id,
      amount: parseAmount(row.amount),
      tier: row.tier,
      startedAt: row.started_at,
      unlocksAt: row.unlocks_at,
      status: row.status as StakeRecord['status'],
    };
  }

  async listStakes(userId: string, status: 'active' | 'closed' | 'pending' | 'all' = 'active', limit?: number): Promise<StakeRecord[]> {
    const page = assertStakesListLimit(limit);
    const rows =
      status === 'all'
        ? await this.sql<
            Array<{
              id: string;
              user_id: string;
              amount: string;
              tier: StakeTier;
              started_at: Date;
              unlocks_at: Date | null;
              status: string;
            }>
          >`
            SELECT id, user_id, amount, tier, started_at, unlocks_at, status
              FROM token.stakes
             WHERE user_id = ${userId} AND status IN ('pending', 'active', 'unstaking', 'closed')
             ORDER BY started_at DESC, id ASC
             LIMIT ${page}
          `
        : await this.sql<
            Array<{
              id: string;
              user_id: string;
              amount: string;
              tier: StakeTier;
              started_at: Date;
              unlocks_at: Date | null;
              status: string;
            }>
          >`
            SELECT id, user_id, amount, tier, started_at, unlocks_at, status
              FROM token.stakes
             WHERE user_id = ${userId} AND status = ${status}
             ORDER BY started_at DESC, id ASC
             LIMIT ${page}
          `;

    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      amount: parseAmount(row.amount),
      tier: row.tier,
      startedAt: row.started_at,
      unlocksAt: row.unlocks_at,
      status: row.status as StakeRecord['status'],
    }));
  }

  async feeDiscountSchedule(now: number = Date.now()): Promise<FeeDiscountSchedule> {
    const cached = this.feeScheduleCache;
    if (cached && this.feeScheduleTtlMs > 0 && now - cached.loadedAt < this.feeScheduleTtlMs) return cached.schedule;

    const generation = this.feeScheduleGeneration;
    const raw = await readFeeDiscountRow(this.sql);
    if (feeDiscountScheduleBlank(raw)) {
      throwParamsUnset('token_params.fee_discount_schedule');
    }

    let schedule: FeeDiscountSchedule;
    try {
      schedule = parseFeeDiscountSchedule(raw);
    } catch (err) {
      if (err instanceof TokenError) throw err;
      throw new TokenError('token_params.fee_discount_schedule is not a valid schedule', 'token.params_invalid');
    }
    if (generation === this.feeScheduleGeneration) this.feeScheduleCache = { schedule, loadedAt: now };
    return schedule;
  }

  async feeDiscountScheduleRow(): Promise<{ schedule: JsonValue; version: string }> {
    const raw = await readFeeDiscountRow(this.sql);
    return { schedule: feeDiscountScheduleBlank(raw) ? null : jsonValueSchema.parse(raw), version: feeDiscountScheduleVersion(raw) };
  }

  async publishFeeDiscountSchedule(input: {
    schedule: unknown;
    expectedVersion: string;
  }): Promise<{ schedule: PublishedFeeDiscountSchedule; version: string; previousVersion: string }> {
    const schedule = feeDiscountLadderToPublish(input.schedule);
    const written = await transaction(this.sql, async (tx) => {
      const previousVersion = feeDiscountScheduleVersion(await readFeeDiscountRow(tx, { forUpdate: true }));
      if (previousVersion !== input.expectedVersion) {
        throw new TokenError(
          `expectedVersion ${input.expectedVersion} is stale; the stored schedule is ${previousVersion}`,
          'token.fee_discount_stale',
        );
      }
      await tx`
        UPDATE token.token_params SET fee_discount_schedule = ${tx.json(schedule as never)}, updated_at = now() WHERE id = true
      `;
      return { previousVersion };
    });
    this.feeScheduleGeneration += 1;
    this.feeScheduleCache = null;
    return { schedule, version: feeDiscountScheduleVersion(schedule), previousVersion: written.previousVersion };
  }

  async accessOf(userId: string) {
    const [staked, schedule] = await Promise.all([this.stakeOf(userId), this.feeDiscountSchedule()]);
    return { staked, tier: accessTierFor(staked), feeDiscountBps: feeDiscountBps(staked, schedule) };
  }

  async stakeAccessOf(userId: string) {
    const [staked, schedule] = await Promise.all([
      this.stakeOf(userId),
      this.feeDiscountSchedule().catch((err: unknown) => {
        if (err instanceof TokenError && err.code === 'token.params_unset') return null;
        throw err;
      }),
    ]);
    return {
      staked,
      tier: accessTierFor(staked),
      feeDiscountBps: schedule === null ? null : feeDiscountBps(staked, schedule),
    };
  }
}
