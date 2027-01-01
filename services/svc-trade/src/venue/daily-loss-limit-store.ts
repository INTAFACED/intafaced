import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import type { CountedDay } from './closed-desk-day.js';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';

export type DailyLossMode = 'advisory' | 'blocking';

export interface DailyLossTerms {
  readonly mode: DailyLossMode;
  readonly limit: Amount;
}

export interface DailyLossKey {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
}

export interface DailyLossRecord extends DailyLossKey {
  readonly asset: string;
  readonly active: DailyLossTerms | null;
  readonly pending: { readonly terms: DailyLossTerms | null; readonly effectiveAt: Date } | null;
  /** When a day's loss was last seen to reach a limit that stops new trades. */
  readonly reachedAt?: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface DailyLossWarnedOrder {
  readonly venueClientOrderId: string;
  readonly asset: string;
  readonly limit: Amount;
  readonly loss: Amount;
  readonly warnedAt: Date;
}

export interface DailyLossLimitStore {
  get(key: DailyLossKey): Promise<DailyLossRecord | null>;
  noteWarned(key: DailyLossKey, orders: readonly DailyLossWarnedOrder[]): Promise<void>;
  warned(key: DailyLossKey): Promise<readonly DailyLossWarnedOrder[]>;
  update(key: DailyLossKey, fn: (current: DailyLossRecord | null) => DailyLossRecord): Promise<DailyLossRecord>;
  /** Keeps the first moment of the day that began at `since`, and answers it. */
  noteReached(key: DailyLossKey, at: Date, since: Date): Promise<Date>;
  /** A limit seen reached since `from` was reached on an account that is gone: a copy the person gave back. An earlier one stays. */
  forgetReached(key: DailyLossKey, from: Date): Promise<void>;
  /** Every limit that stops new trades at this moment. */
  blocking(venueId: string, now: Date): Promise<readonly DailyLossRecord[]>;
  /** The last day that was counted whole for this account. Null: none, or it can't be read, so the day is counted. */
  countedDay(key: DailyLossKey): Promise<CountedDay | null>;
  keepCounted(key: DailyLossKey, day: CountedDay | null): Promise<void>;
}

const Exact = z.string().transform((text) => parseAmount(text));
const Counted = z.object({
  since: z.number(),
  countedAt: z.number(),
  asset: z.string(),
  result: Exact,
  paid: Exact,
  look: z.object({
    cash: Exact.nullable(),
    coins: z.string(),
    positions: z.array(z.object({ symbol: z.string(), side: z.enum(['long', 'short']), size: Exact, entryPrice: Exact, markPrice: Exact })),
  }),
});

/** As it lies in the database: every amount as its exact text. */
function countedText({ since, countedAt, asset, result, paid, look }: CountedDay): string {
  const positions = look.positions.map(({ symbol, side, size, entryPrice, markPrice }) => ({ symbol, side, size, entryPrice, markPrice }));
  const day = { since, countedAt, asset, result, paid, look: { cash: look.cash, coins: look.coins, positions } };
  return JSON.stringify(day, (_name, value: unknown) => (typeof value === 'bigint' ? formatAmount(value) : value));
}

const id = (k: DailyLossKey) => `${k.userId}\n${k.venueId}\n${k.owner}`;

export class InMemoryDailyLossLimitStore implements DailyLossLimitStore {
  readonly rows = new Map<string, DailyLossRecord>();
  readonly warnings = new Map<string, Map<string, DailyLossWarnedOrder>>();
  readonly counted = new Map<string, CountedDay>();
  async get(key: DailyLossKey) {
    return this.rows.get(id(key)) ?? null;
  }
  async noteWarned(key: DailyLossKey, orders: readonly DailyLossWarnedOrder[]) {
    let mine = this.warnings.get(id(key));
    if (!mine) this.warnings.set(id(key), (mine = new Map()));
    for (const o of orders) if (!mine.has(o.venueClientOrderId)) mine.set(o.venueClientOrderId, o);
  }
  async warned(key: DailyLossKey) {
    return [...(this.warnings.get(id(key))?.values() ?? [])];
  }
  async update(key: DailyLossKey, fn: (current: DailyLossRecord | null) => DailyLossRecord) {
    const next = fn(this.rows.get(id(key)) ?? null);
    this.rows.set(id(key), next);
    return next;
  }
  async noteReached(key: DailyLossKey, at: Date, since: Date) {
    const row = this.rows.get(id(key));
    if (!row) return at;
    if (row.reachedAt && row.reachedAt >= since) return row.reachedAt;
    this.rows.set(id(key), { ...row, reachedAt: at });
    return at;
  }
  async forgetReached(key: DailyLossKey, from: Date) {
    const row = this.rows.get(id(key));
    if (row?.reachedAt && row.reachedAt >= from) this.rows.set(id(key), { ...row, reachedAt: null });
  }
  async countedDay(key: DailyLossKey) {
    return this.counted.get(id(key)) ?? null;
  }
  async keepCounted(key: DailyLossKey, day: CountedDay | null) {
    if (day) this.counted.set(id(key), day);
    else this.counted.delete(id(key));
  }
  async blocking(venueId: string, now: Date) {
    return [...this.rows.values()].filter(
      (r) => r.venueId === venueId && (r.pending && r.pending.effectiveAt <= now ? r.pending.terms : r.active)?.mode === 'blocking',
    );
  }
}

const Row = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  asset: z.string(),
  mode: z.enum(['advisory', 'blocking']).nullable(),
  limit_amount: z.string().nullable(),
  pending: z.boolean(),
  pending_mode: z.enum(['advisory', 'blocking']).nullable(),
  pending_limit: z.string().nullable(),
  pending_effective_at: z.date().nullable(),
  reached_at: z.date().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type Row = z.infer<typeof Row>;

const terms = (mode: DailyLossMode | null, limit: string | null): DailyLossTerms | null =>
  mode === null || limit === null ? null : { mode, limit: parseAmount(limit) };

const recordOf = (r: Row): DailyLossRecord => ({
  userId: r.user_id,
  venueId: r.venue_id,
  owner: r.owner,
  asset: r.asset,
  active: terms(r.mode, r.limit_amount),
  pending:
    r.pending && r.pending_effective_at ? { terms: terms(r.pending_mode, r.pending_limit), effectiveAt: r.pending_effective_at } : null,
  reachedAt: r.reached_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** The person's own limit inside of somebody else's step. Whoever changes it waits until that step is done. */
export async function limitHeldBy(tx: TransactionSql, { userId, venueId, owner }: DailyLossKey): Promise<DailyLossRecord | null> {
  const rows = Row.array().parse(
    await tx`
      SELECT * FROM trade.user_venue_daily_loss_limits WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner} FOR SHARE`,
  );
  return rows[0] ? recordOf(rows[0]) : null;
}

const ReachedRow = z.object({ reached_at: z.date() });
const CountedRow = z.object({ counted_day: z.string() });
const WarnedRow = z.object({
  venue_client_order_id: z.string(),
  asset: z.string(),
  limit_amount: z.string(),
  loss_amount: z.string(),
  warned_at: z.date(),
});

export class SqlDailyLossLimitStore implements DailyLossLimitStore {
  constructor(private readonly sql: Sql) {}

  async noteWarned({ userId, venueId, owner }: DailyLossKey, orders: readonly DailyLossWarnedOrder[]) {
    for (const o of orders) {
      await this.sql`
        INSERT INTO trade.user_venue_daily_loss_warnings
          (user_id, venue_id, owner, venue_client_order_id, asset, limit_amount, loss_amount, warned_at)
        VALUES (${userId}, ${venueId}, ${owner}, ${o.venueClientOrderId}, ${o.asset}, ${formatAmount(o.limit)},
          ${formatAmount(o.loss)}, ${o.warnedAt})
        ON CONFLICT (user_id, venue_id, owner, venue_client_order_id) DO NOTHING`;
    }
  }

  async warned({ userId, venueId, owner }: DailyLossKey) {
    const rows = WarnedRow.array().parse(
      await this.sql`
      SELECT venue_client_order_id, asset, limit_amount::text AS limit_amount, loss_amount::text AS loss_amount, warned_at
      FROM trade.user_venue_daily_loss_warnings
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    return rows.map((r) => ({
      venueClientOrderId: r.venue_client_order_id,
      asset: r.asset,
      limit: parseAmount(r.limit_amount),
      loss: parseAmount(r.loss_amount),
      warnedAt: r.warned_at,
    }));
  }

  async get({ userId, venueId, owner }: DailyLossKey) {
    const rows = Row.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_daily_loss_limits WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async noteReached({ userId, venueId, owner }: DailyLossKey, at: Date, since: Date) {
    const rows = ReachedRow.array().parse(
      await this.sql`
      UPDATE trade.user_venue_daily_loss_limits
      SET reached_at = CASE WHEN reached_at >= ${since} THEN reached_at ELSE ${at} END
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}
      RETURNING reached_at`,
    );
    return rows[0]?.reached_at ?? at;
  }

  async forgetReached({ userId, venueId, owner }: DailyLossKey, from: Date) {
    await this.sql`
      UPDATE trade.user_venue_daily_loss_limits
      SET reached_at = NULL
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner} AND reached_at >= ${from}`;
  }

  async blocking(venueId: string, now: Date) {
    const rows = Row.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_daily_loss_limits
      WHERE venue_id = ${venueId}
        AND CASE WHEN pending AND pending_effective_at <= ${now} THEN pending_mode ELSE mode END = 'blocking'`,
    );
    return rows.map(recordOf);
  }

  async countedDay({ userId, venueId, owner }: DailyLossKey) {
    const rows = CountedRow.array().parse(
      await this.sql`
      SELECT counted_day FROM trade.user_venue_daily_loss_limits
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner} AND counted_day IS NOT NULL`,
    );
    const kept = rows[0] && Counted.safeParse(JSON.parse(rows[0].counted_day));
    return kept?.success ? kept.data : null;
  }

  async keepCounted({ userId, venueId, owner }: DailyLossKey, day: CountedDay | null) {
    await this.sql`
      UPDATE trade.user_venue_daily_loss_limits SET counted_day = ${day && countedText(day)}
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
  }

  async update(key: DailyLossKey, fn: (current: DailyLossRecord | null) => DailyLossRecord) {
    return this.sql.begin(async (tx) => {
      const locked = Row.array().parse(
        await tx`
        SELECT * FROM trade.user_venue_daily_loss_limits
        WHERE user_id = ${key.userId} AND venue_id = ${key.venueId} AND owner = ${key.owner}
        FOR UPDATE`,
      );
      const next = fn(locked[0] ? recordOf(locked[0]) : null);
      const a = next.active;
      const p = next.pending;
      const amt = (v: Amount | undefined) => (v === undefined ? null : formatAmount(v));
      const rows = Row.array().parse(
        await tx`
        INSERT INTO trade.user_venue_daily_loss_limits
          (user_id, venue_id, owner, asset, mode, limit_amount, pending, pending_mode, pending_limit, pending_effective_at,
           created_at, updated_at)
        VALUES (${key.userId}, ${key.venueId}, ${key.owner}, ${next.asset}, ${a?.mode ?? null}, ${amt(a?.limit)},
          ${p !== null}, ${p?.terms?.mode ?? null}, ${amt(p?.terms?.limit)}, ${p?.effectiveAt ?? null},
          ${next.createdAt}, ${next.updatedAt})
        ON CONFLICT (user_id, venue_id, owner) DO UPDATE SET
          mode = EXCLUDED.mode,
          limit_amount = EXCLUDED.limit_amount,
          pending = EXCLUDED.pending,
          pending_mode = EXCLUDED.pending_mode,
          pending_limit = EXCLUDED.pending_limit,
          pending_effective_at = EXCLUDED.pending_effective_at,
          updated_at = EXCLUDED.updated_at
        RETURNING *`,
      );
      const row = rows[0];
      if (!row) throw new Error('trade.user_venue_daily_loss_limits: the save returned no row');
      return recordOf(row);
    });
  }
}

const inlineSchema1 = z.object({ pending_effective_at: z.date() }).array();

export function ageDailyLossLimit(sql: Sql) {
  return async (owner: string, ms: number) => {
    const rows = inlineSchema1.parse(
      await sql`
          UPDATE trade.user_venue_daily_loss_limits
          SET pending_effective_at = pending_effective_at - make_interval(secs => ${ms / 1000}),
              updated_at = updated_at - make_interval(secs => ${ms / 1000})
          WHERE owner = ${owner.toLowerCase()} AND pending
          RETURNING pending_effective_at`,
    );
    const row = rows[0];
    return row ? { pendingEffectiveAt: row.pending_effective_at.toISOString() } : null;
  };
}
