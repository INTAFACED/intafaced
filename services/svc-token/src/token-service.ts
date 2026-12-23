import type { Sql } from 'postgres';
import { jsonValueSchema, type JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { transaction, type Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, tokenStakeAccount, MoneyError, type Amount } from '@intafaced/ledger-client';
import {
  accessTierFor,
  feeDiscountBps,
  feeDiscountScheduleBlank,
  feeDiscountScheduleVersion,
  parseFeeDiscountSchedule,
  publishableFeeDiscountSchedule,
  type FeeDiscountSchedule,
  type PublishedFeeDiscountSchedule,
  type StakeTier,
} from './economics/staking.js';
import type { TokenLedger } from './ledger-client.js';

export class TokenError extends Error {
  constructor(
    message: string,
    readonly code:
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
    options: TokenServiceOptions,
  ) {
    this.assetId = options.assetId ?? 'IFC';
    this.feeScheduleTtlMs = options.feeScheduleTtlMs ?? 60_000;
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
