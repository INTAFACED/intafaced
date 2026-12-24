import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { REGULAR_FEE_TIER } from '../spot/fee-schedule.js';
import { presentVenueSellQuote, SqlVenueSellQuoteStore } from '../venue/venue-sell-quotes.js';
import { requireOperator, TradeOpsError } from './common.js';

const FEES_DESK_LIST_MAX = 100;

export interface SnapshotRunRow {
  readonly instant: string;
  readonly scheduleVersion: string;
  readonly accounts: number;
  readonly aboveRegular: number;
  readonly countedVolume: string;
  readonly completedAt: string;
}

export interface FeesConvertDeskDeps {
  readonly sql: Sql;
}

function limitOf(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > FEES_DESK_LIST_MAX) {
    throw new TradeOpsError('fees_desk_limit_unset', `limit is required (1-${FEES_DESK_LIST_MAX}); this read does not invent a page size`);
  }
  return limit;
}

const iso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();
const decimal = (value: string): string => formatAmount(parseAmount(value));

export class FeesConvertDesk {
  constructor(private readonly deps: FeesConvertDeskDeps) {}

  async snapshotRuns(principal: Principal, limit: number): Promise<SnapshotRunRow[]> {
    requireOperator(principal);
    const rows = await this.deps.sql<
      Array<{ instant: Date; schedule_version: string; accounts: number; above: number; volume: string; completed_at: Date }>
    >`
      SELECT r.instant, r.schedule_version, r.accounts, r.completed_at, f.above, f.volume
        FROM (
          SELECT instant, schedule_version, accounts, completed_at
            FROM trade.fee_tier_snapshot_runs
           ORDER BY instant DESC
           LIMIT ${limitOf(limit)}
        ) r
        CROSS JOIN LATERAL (
          SELECT count(*) FILTER (WHERE s.tier_id <> ${REGULAR_FEE_TIER})::int AS above,
                 coalesce(sum(s.volume_30d), 0)::text AS volume
            FROM trade.fee_tier_snapshots s
           WHERE s.instant = r.instant
        ) f
       ORDER BY r.instant DESC`;
    return rows.map((row) => ({
      instant: iso(row.instant),
      scheduleVersion: row.schedule_version,
      accounts: row.accounts,
      aboveRegular: row.above,
      countedVolume: decimal(row.volume),
      completedAt: iso(row.completed_at),
    }));
  }

  async venueSellQuotes(principal: Principal, limit: number): Promise<Array<ReturnType<typeof presentVenueSellQuote>>> {
    requireOperator(principal);
    return (await new SqlVenueSellQuoteStore(this.deps.sql).latest(limitOf(limit))).map(presentVenueSellQuote);
  }
}
