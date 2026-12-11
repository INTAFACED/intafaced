import type { Sql } from 'postgres';
import { z } from 'zod';

export type TradeLimitMode = 'advisory' | 'blocking';

export interface TradeLimitTerms {
  readonly mode: TradeLimitMode;
  readonly perHour: number | null;
  readonly perDay: number | null;
}

export interface TradeLimitKey {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
}

export interface TradeLimitRecord extends TradeLimitKey {
  readonly active: TradeLimitTerms | null;
  readonly pending: { readonly terms: TradeLimitTerms | null; readonly effectiveAt: Date } | null;
  /** When the limit was last turned on: opening orders placed before it are not counted. */
  readonly countsFrom: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface TradeLimitStore {
  get(key: TradeLimitKey): Promise<TradeLimitRecord | null>;
  update(key: TradeLimitKey, fn: (current: TradeLimitRecord | null) => TradeLimitRecord): Promise<TradeLimitRecord>;
}

const id = (k: TradeLimitKey) => `${k.userId}\n${k.venueId}\n${k.owner}`;

export class InMemoryTradeLimitStore implements TradeLimitStore {
  readonly rows = new Map<string, TradeLimitRecord>();
  async get(key: TradeLimitKey) {
    return this.rows.get(id(key)) ?? null;
  }
  async update(key: TradeLimitKey, fn: (current: TradeLimitRecord | null) => TradeLimitRecord) {
    const next = fn(this.rows.get(id(key)) ?? null);
    this.rows.set(id(key), next);
    return next;
  }
}

const Mode = z.enum(['advisory', 'blocking']);
const Row = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  mode: Mode.nullable(),
  per_hour: z.number().int().nullable(),
  per_day: z.number().int().nullable(),
  pending: z.boolean(),
  pending_mode: Mode.nullable(),
  pending_per_hour: z.number().int().nullable(),
  pending_per_day: z.number().int().nullable(),
  pending_effective_at: z.date().nullable(),
  counts_from: z.date().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type Row = z.infer<typeof Row>;

const terms = (mode: TradeLimitMode | null, perHour: number | null, perDay: number | null): TradeLimitTerms | null =>
  mode === null ? null : { mode, perHour, perDay };

const recordOf = (r: Row): TradeLimitRecord => ({
  userId: r.user_id,
  venueId: r.venue_id,
  owner: r.owner,
  active: terms(r.mode, r.per_hour, r.per_day),
  pending:
    r.pending && r.pending_effective_at
      ? { terms: terms(r.pending_mode, r.pending_per_hour, r.pending_per_day), effectiveAt: r.pending_effective_at }
      : null,
  countsFrom: r.counts_from,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export class SqlTradeLimitStore implements TradeLimitStore {
  constructor(private readonly sql: Sql) {}

  async get({ userId, venueId, owner }: TradeLimitKey) {
    const rows = Row.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_trade_limits WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async update(key: TradeLimitKey, fn: (current: TradeLimitRecord | null) => TradeLimitRecord) {
    return this.sql.begin(async (tx) => {
      const locked = Row.array().parse(
        await tx`
        SELECT * FROM trade.user_venue_trade_limits
        WHERE user_id = ${key.userId} AND venue_id = ${key.venueId} AND owner = ${key.owner}
        FOR UPDATE`,
      );
      const next = fn(locked[0] ? recordOf(locked[0]) : null);
      const a = next.active;
      const p = next.pending;
      const rows = Row.array().parse(
        await tx`
        INSERT INTO trade.user_venue_trade_limits
          (user_id, venue_id, owner, mode, per_hour, per_day, pending, pending_mode, pending_per_hour, pending_per_day,
           pending_effective_at, counts_from, created_at, updated_at)
        VALUES (${key.userId}, ${key.venueId}, ${key.owner}, ${a?.mode ?? null}, ${a?.perHour ?? null}, ${a?.perDay ?? null},
          ${p !== null}, ${p?.terms?.mode ?? null}, ${p?.terms?.perHour ?? null}, ${p?.terms?.perDay ?? null},
          ${p?.effectiveAt ?? null}, ${next.countsFrom}, ${next.createdAt}, ${next.updatedAt})
        ON CONFLICT (user_id, venue_id, owner) DO UPDATE SET
          mode = EXCLUDED.mode,
          per_hour = EXCLUDED.per_hour,
          per_day = EXCLUDED.per_day,
          pending = EXCLUDED.pending,
          pending_mode = EXCLUDED.pending_mode,
          pending_per_hour = EXCLUDED.pending_per_hour,
          pending_per_day = EXCLUDED.pending_per_day,
          pending_effective_at = EXCLUDED.pending_effective_at,
          counts_from = EXCLUDED.counts_from,
          updated_at = EXCLUDED.updated_at
        RETURNING *`,
      );
      const row = rows[0];
      if (!row) throw new Error('trade.user_venue_trade_limits: the save returned no row');
      return recordOf(row);
    });
  }
}

/** The TEST age door's `trade-limit` subject: a waiting loosening of the owner's trade limit, made `ms` older. */
export function ageTradeLimit(sql: Sql) {
  return async (owner: string, ms: number) => {
    const rows = z
      .object({ pending_effective_at: z.date() })
      .array()
      .parse(
        await sql`
          UPDATE trade.user_venue_trade_limits
          SET pending_effective_at = pending_effective_at - make_interval(secs => ${ms / 1000}),
              updated_at = updated_at - make_interval(secs => ${ms / 1000})
          WHERE owner = ${owner.toLowerCase()} AND pending
          RETURNING pending_effective_at`,
      );
    const row = rows[0];
    return row ? { pendingEffectiveAt: row.pending_effective_at.toISOString() } : null;
  };
}
