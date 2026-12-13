import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';
import type { RankPerks } from '@intafaced/contracts';
import { RANK_TIERS, perksFor, rankForXp, tierFor, xpToNextRank, type RankTier } from './thresholds.js';

export interface RankSnapshot {
  readonly userId: string;
  readonly rank: number;
  readonly title: string;
  readonly xp: bigint;
  readonly seasonXp: bigint;
  readonly xpToNext: bigint | null;
  readonly perks: RankPerks;
  readonly updatedAt: Date;
}

export interface AwardXpInput {
  readonly userId: string;
  readonly sourceModule: string;
  readonly action: string;
  readonly xpDelta: number;
  readonly idempotencyKey: string;
  readonly meta?: Record<string, unknown>;
}

export interface AwardResult {
  readonly snapshot: RankSnapshot;
  readonly applied: boolean;
  readonly rankChanged: boolean;
  readonly previousRank: number;
}

export class RankService {
  private tiers: readonly RankTier[] = RANK_TIERS;
  private loadTiersChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly sql: Sql,
    private readonly bus: EventBus,
  ) {}

  async loadTiers(): Promise<void> {
    const run = this.loadTiersChain.then(async () => {
      const rows = await this.sql<Array<{ rank: number; xp_required: string; title: string; perks: RankPerks }>>`
        SELECT rank, xp_required, title, perks FROM rank_thresholds ORDER BY rank ASC
      `;
      if (rows.length > 0) {
        this.tiers = rows.map((r) => ({ rank: r.rank, xpRequired: BigInt(r.xp_required), title: r.title, perks: r.perks }));
      }
    });
    this.loadTiersChain = run.catch(() => undefined);
    return run;
  }

  async seedTiers(): Promise<void> {
    for (const tier of RANK_TIERS) {
      await this.sql`
        INSERT INTO rank_thresholds (rank, xp_required, title, perks)
        VALUES (${tier.rank}, ${tier.xpRequired.toString()}, ${tier.title}, ${this.sql.json(tier.perks as never)})
        ON CONFLICT (rank) DO NOTHING
      `;
    }
    await this.loadTiers();
  }

  async awardXp(input: AwardXpInput): Promise<AwardResult> {
    const outcome = await transaction(
      this.sql,
      async (tx) => {
        const current = await this.lockRankState(tx, input.userId);

        const inserted = await tx<Array<{ id: string }>>`
          INSERT INTO xp_events (user_id, source_module, action, xp_delta, meta, idempotency_key)
          VALUES (
            ${input.userId}, ${input.sourceModule}, ${input.action}, ${input.xpDelta},
            ${tx.json((input.meta ?? {}) as never)}, ${input.idempotencyKey}
          )
          ON CONFLICT (idempotency_key) DO NOTHING
          RETURNING id
        `;

        const insertedRow = inserted[0];
        if (!insertedRow) {
          return {
            result: {
              snapshot: this.snapshotOf(input.userId, current.xp, current.seasonXp, current.updatedAt),
              applied: false,
              rankChanged: false,
              previousRank: current.rank,
            },
            announcement: null,
          };
        }

        const xpEventId = insertedRow.id;
        const xp = current.xp + BigInt(input.xpDelta);
        const seasonXp = current.seasonXp + BigInt(input.xpDelta);

        const clampedXp = xp < 0n ? 0n : xp;
        const clampedSeasonXp = seasonXp < 0n ? 0n : seasonXp;

        const nextRank = rankForXp(clampedXp, this.tiers);
        const updatedAt = new Date();

        await tx`
          INSERT INTO rank_state (user_id, rank, xp, season_xp, updated_at)
          VALUES (${input.userId}, ${nextRank}, ${clampedXp.toString()}, ${clampedSeasonXp.toString()}, ${updatedAt})
          ON CONFLICT (user_id) DO UPDATE
            SET rank = EXCLUDED.rank, xp = EXCLUDED.xp, season_xp = EXCLUDED.season_xp, updated_at = EXCLUDED.updated_at
        `;

        const snapshot = this.snapshotOf(input.userId, clampedXp, clampedSeasonXp, updatedAt);
        const rankChanged = nextRank !== current.rank;

        return {
          result: { snapshot, applied: true, rankChanged, previousRank: current.rank },
          announcement: rankChanged
            ? {
                payload: {
                  userId: input.userId,
                  rank: nextRank,
                  previousRank: current.rank,
                  xp: clampedXp.toString(),
                },
                idempotencyKey: `rank:${input.userId}:${xpEventId}:${current.rank}:${nextRank}:${clampedXp}`,
              }
            : null,
        };
      },
      {
        isolation: 'read committed',
        maxAttempts: 10,
      },
    );

    if (outcome.announcement) {
      await this.bus.publish('rankUpdated', outcome.announcement.payload, {
        idempotencyKey: outcome.announcement.idempotencyKey,
      });
    }

    return outcome.result;
  }

  async get(userId: string): Promise<RankSnapshot> {
    const rows = await this.sql<Array<{ rank: number; xp: string; season_xp: string; updated_at: Date }>>`
      SELECT rank, xp, season_xp, updated_at FROM rank_state WHERE user_id = ${userId}
    `;
    const row = rows[0];
    return row
      ? this.snapshotOf(userId, BigInt(row.xp), BigInt(row.season_xp), row.updated_at)
      : this.snapshotOf(userId, 0n, 0n, new Date());
  }

  async perks(userId: string): Promise<RankPerks> {
    return (await this.get(userId)).perks;
  }

  feeDiscountBpsForXp(xp: string | bigint | null | undefined): number {
    const parsed = xp === null || xp === undefined ? 0n : typeof xp === 'bigint' ? xp : BigInt(xp);
    return perksFor(rankForXp(parsed, this.tiers), this.tiers).feeDiscountBps;
  }

  async resetSeason(): Promise<number> {
    const result = await this.sql`UPDATE rank_state SET season_xp = 0, updated_at = now()`;
    return result.count;
  }

  private async lockRankState(tx: Queryable, userId: string): Promise<{ rank: number; xp: bigint; seasonXp: bigint; updatedAt: Date }> {
    await tx`INSERT INTO rank_state (user_id) VALUES (${userId}) ON CONFLICT (user_id) DO NOTHING`;
    const rows = await tx<Array<{ rank: number; xp: string; season_xp: string; updated_at: Date }>>`
      SELECT rank, xp, season_xp, updated_at FROM rank_state WHERE user_id = ${userId} FOR UPDATE
    `;
    const row = rows[0]!;
    return { rank: row.rank, xp: BigInt(row.xp), seasonXp: BigInt(row.season_xp), updatedAt: row.updated_at };
  }

  private snapshotOf(userId: string, xp: bigint, seasonXp: bigint, updatedAt: Date): RankSnapshot {
    const rank = rankForXp(xp, this.tiers);
    return {
      userId,
      rank,
      title: tierFor(rank, this.tiers).title,
      xp,
      seasonXp,
      xpToNext: xpToNextRank(xp, this.tiers),
      perks: perksFor(rank, this.tiers),
      updatedAt,
    };
  }
}
