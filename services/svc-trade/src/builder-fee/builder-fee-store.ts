import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { z } from 'zod';

export function builderFeeVenueAccount(account: Pick<UserVenueAccount, 'owner' | 'subAccount'>): string {
  return account.subAccount === null ? account.owner : `${account.owner}/${account.subAccount}`;
}

export type LoggedBuilderFeeStatus = 'posted' | 'refused' | 'not_our_order';

export interface LoggedBuilderFee {
  readonly venueId: string;
  readonly fillId: string;
  readonly userId: string;
  readonly account: UserVenueAccount;
  readonly assetId: string;
  readonly amount: Amount;
  readonly filledAt: Date;
  readonly status: LoggedBuilderFeeStatus;
  readonly refusalCode: string | null;
  readonly ledgerTxId: string | null;
}

export interface BuilderFeeStop {
  readonly venueId: string;
  readonly venueAccount: string | null;
  readonly fillId: string | null;
  readonly code: string;
  readonly message: string;
}

export interface BuilderFeeRunState {
  readonly lastCompleteAt: Date | null;
  readonly lastStopAt: Date | null;
  readonly lastStop: BuilderFeeStop | null;
}

export interface BuilderFeeAccount {
  readonly userId: string;
  readonly account: UserVenueAccount;
  readonly since: Date;
}

export interface BuilderFeeStore {
  accounts(venueId: string): Promise<BuilderFeeAccount[]>;
  record(row: LoggedBuilderFee, at: Date): Promise<void>;
  inPeriod(venueId: string, from: Date, to: Date): Promise<LoggedBuilderFee[]>;
  markComplete(venueId: string, at: Date): Promise<void>;
  markStopped(stop: BuilderFeeStop, at: Date): Promise<void>;
  runState(venueId: string): Promise<BuilderFeeRunState>;
  ofUser(userId: string, account: UserVenueAccount, since: Date): Promise<LoggedBuilderFee[]>;
}

const NO_RUNS: BuilderFeeRunState = { lastCompleteAt: null, lastStopAt: null, lastStop: null };
const rowId = (row: Pick<LoggedBuilderFee, 'venueId' | 'account' | 'fillId'>) =>
  `${row.venueId}\u0000${builderFeeVenueAccount(row.account)}\u0000${row.fillId}`;

export const BUILDER_FEE_READ_OVERLAP_MS = 60_000;

function readFrom(latestMs: number, refusedMs: readonly number[]): number {
  return Math.min(latestMs - BUILDER_FEE_READ_OVERLAP_MS, ...refusedMs);
}

export class InMemoryBuilderFeeStore implements BuilderFeeStore {
  readonly rows = new Map<string, LoggedBuilderFee>();
  readonly runs = new Map<string, BuilderFeeRunState>();
  constructor(private readonly orderAccounts: () => BuilderFeeAccount[] = () => []) {}

  async accounts(venueId: string): Promise<BuilderFeeAccount[]> {
    return this.orderAccounts()
      .filter((a) => a.account.venueId === venueId)
      .map((a) => {
        const mine = [...this.rows.values()].filter(
          (r) => r.venueId === venueId && r.account.owner === a.account.owner && r.account.subAccount === a.account.subAccount,
        );
        const times = (rows: LoggedBuilderFee[]) => rows.map((r) => r.filledAt.getTime());
        if (mine.length === 0) return a;
        return { ...a, since: new Date(readFrom(Math.max(...times(mine)), times(mine.filter((r) => r.status === 'refused')))) };
      });
  }

  async record(row: LoggedBuilderFee, _at?: Date): Promise<void> {
    const id = rowId(row);
    if (this.rows.get(id)?.status === 'posted') return;
    this.rows.set(id, row);
  }

  async markComplete(venueId: string, at: Date): Promise<void> {
    this.runs.set(venueId, { ...(this.runs.get(venueId) ?? NO_RUNS), lastCompleteAt: at });
  }

  async markStopped(stop: BuilderFeeStop, at: Date): Promise<void> {
    this.runs.set(stop.venueId, { ...(this.runs.get(stop.venueId) ?? NO_RUNS), lastStopAt: at, lastStop: stop });
  }

  async runState(venueId: string): Promise<BuilderFeeRunState> {
    return this.runs.get(venueId) ?? NO_RUNS;
  }

  async ofUser(userId: string, account: UserVenueAccount, since: Date): Promise<LoggedBuilderFee[]> {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.userId === userId &&
          r.venueId === account.venueId &&
          builderFeeVenueAccount(r.account) === builderFeeVenueAccount(account) &&
          r.filledAt >= since,
      )
      .sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId));
  }

  async inPeriod(venueId: string, from: Date, to: Date): Promise<LoggedBuilderFee[]> {
    return [...this.rows.values()]
      .filter((r) => r.venueId === venueId && r.filledAt >= from && r.filledAt < to)
      .sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId) || rowId(a).localeCompare(rowId(b)));
  }
}

interface Row {
  venue_id: string;
  fill_id: string;
  user_id: string;
  owner: string;
  sub_account: string | null;
  asset_id: string;
  amount: string;
  filled_at: Date;
  status: LoggedBuilderFeeStatus;
  refusal_code: string | null;
  ledger_tx_id: string | null;
}

export class SqlBuilderFeeStore implements BuilderFeeStore {
  constructor(private readonly sql: Sql) {}

  async accounts(venueId: string): Promise<BuilderFeeAccount[]> {
    const rows = await this.sql<
      {
        user_id: string;
        owner: string;
        sub_account: string | null;
        first_at: Date;
        latest_fill: Date | null;
        oldest_refused: Date | null;
      }[]
    >`
      SELECT a.user_id, a.owner, a.sub_account, a.first_at, f.latest_fill, f.oldest_refused
      FROM (
        -- One row per venue account: a wallet that sent orders under two of our users is read once, under the user who
        -- sent its first one, so each fill posts under one key with one user.
        SELECT DISTINCT ON (owner, sub_account) user_id, owner, sub_account, first_at
        FROM (
          SELECT user_id, prepared->'account'->>'owner' AS owner, prepared->'account'->>'subAccount' AS sub_account,
                 min(created_at) AS first_at
          FROM trade.user_venue_actions
          WHERE venue_id = ${venueId} AND kind IN ('place_order', 'place_orders', 'replace_order') AND signature IS NOT NULL
            AND prepared->'builderFee' IS NOT NULL AND jsonb_typeof(prepared->'builderFee') = 'object'
          GROUP BY 1, 2, 3
        ) per_user
        ORDER BY owner, sub_account, first_at, user_id
      ) a
      LEFT JOIN LATERAL (
        SELECT max(filled_at) AS latest_fill, min(filled_at) FILTER (WHERE status = 'refused') AS oldest_refused
        FROM trade.venue_builder_fees
        WHERE venue_id = ${venueId} AND owner = a.owner AND sub_account IS NOT DISTINCT FROM a.sub_account
      ) f ON true
      ORDER BY a.first_at, a.owner`;
    return rows.map((r) => ({
      userId: r.user_id,
      account: { venueId, owner: r.owner, subAccount: r.sub_account },
      since: r.latest_fill ? new Date(readFrom(r.latest_fill.getTime(), r.oldest_refused ? [r.oldest_refused.getTime()] : [])) : r.first_at,
    }));
  }

  async record(row: LoggedBuilderFee, at: Date): Promise<void> {
    await this.sql`
      INSERT INTO trade.venue_builder_fees
        (venue_id, venue_account, fill_id, user_id, owner, sub_account, asset_id, amount, filled_at, status, refusal_code,
         ledger_tx_id, recorded_at)
      VALUES (${row.venueId}, ${builderFeeVenueAccount(row.account)}, ${row.fillId}, ${row.userId}, ${row.account.owner},
              ${row.account.subAccount}, ${row.assetId}, ${formatAmount(row.amount)}, ${row.filledAt}, ${row.status},
              ${row.refusalCode}, ${row.ledgerTxId}, ${at})
      ON CONFLICT (venue_id, venue_account, fill_id) DO UPDATE SET
        amount = EXCLUDED.amount, status = EXCLUDED.status, refusal_code = EXCLUDED.refusal_code, ledger_tx_id = EXCLUDED.ledger_tx_id,
        recorded_at = EXCLUDED.recorded_at
      WHERE trade.venue_builder_fees.status <> 'posted'`;
  }

  async markComplete(venueId: string, at: Date): Promise<void> {
    await this.sql`
      INSERT INTO trade.venue_builder_fee_runs (venue_id, last_complete_at) VALUES (${venueId}, ${at})
      ON CONFLICT (venue_id) DO UPDATE SET last_complete_at = EXCLUDED.last_complete_at`;
  }

  async markStopped(stop: BuilderFeeStop, at: Date): Promise<void> {
    await this.sql`
      INSERT INTO trade.venue_builder_fee_runs (venue_id, last_stop_at, last_stop)
      VALUES (${stop.venueId}, ${at}, ${this.sql.json(stop as unknown as Parameters<Sql['json']>[0])})
      ON CONFLICT (venue_id) DO UPDATE SET last_stop_at = EXCLUDED.last_stop_at, last_stop = EXCLUDED.last_stop`;
  }

  async runState(venueId: string): Promise<BuilderFeeRunState> {
    const [row] = await this.sql<{ last_complete_at: Date | null; last_stop_at: Date | null; last_stop: BuilderFeeStop | null }[]>`
      SELECT last_complete_at, last_stop_at, last_stop FROM trade.venue_builder_fee_runs WHERE venue_id = ${venueId}`;
    return row ? { lastCompleteAt: row.last_complete_at, lastStopAt: row.last_stop_at, lastStop: row.last_stop } : NO_RUNS;
  }

  async inPeriod(venueId: string, from: Date, to: Date): Promise<LoggedBuilderFee[]> {
    const rows = await this.sql<Row[]>`
      SELECT venue_id, fill_id, user_id, owner, sub_account, asset_id, amount, filled_at, status, refusal_code, ledger_tx_id
      FROM trade.venue_builder_fees
      WHERE venue_id = ${venueId} AND filled_at >= ${from} AND filled_at < ${to}
      ORDER BY filled_at, fill_id, venue_account`;
    return rows.map(fromRow);
  }

  async ofUser(userId: string, account: UserVenueAccount, since: Date): Promise<LoggedBuilderFee[]> {
    const rows = FeeRow.array().parse(
      await this.sql`
      SELECT venue_id, fill_id, user_id, owner, sub_account, asset_id, amount::text AS amount, filled_at, status, refusal_code,
             ledger_tx_id
      FROM trade.venue_builder_fees
      WHERE user_id = ${userId} AND venue_id = ${account.venueId} AND venue_account = ${builderFeeVenueAccount(account)}
        AND filled_at >= ${since}
      ORDER BY filled_at, fill_id`,
    );
    return rows.map(fromRow);
  }
}

const FeeRow = z.object({
  venue_id: z.string(),
  fill_id: z.string(),
  user_id: z.string(),
  owner: z.string(),
  sub_account: z.string().nullable(),
  asset_id: z.string(),
  amount: z.string(),
  filled_at: z.date(),
  status: z.enum(['posted', 'refused', 'not_our_order']),
  refusal_code: z.string().nullable(),
  ledger_tx_id: z.string().nullable(),
});

function fromRow(r: Row): LoggedBuilderFee {
  return {
    venueId: r.venue_id,
    fillId: r.fill_id,
    userId: r.user_id,
    account: { venueId: r.venue_id, owner: r.owner, subAccount: r.sub_account },
    assetId: r.asset_id,
    amount: parseAmount(r.amount),
    filledAt: r.filled_at,
    status: r.status,
    refusalCode: r.refusal_code,
    ledgerTxId: r.ledger_tx_id,
  };
}
