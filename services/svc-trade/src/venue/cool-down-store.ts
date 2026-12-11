import type { Sql } from 'postgres';
import { z } from 'zod';

export type CoolDownMode = 'advisory' | 'blocking';

export interface CoolDownTerms {
  readonly mode: CoolDownMode;
  readonly minutes: number;
}

export interface CoolDownKey {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
}

export interface CoolDownRecord extends CoolDownKey {
  readonly active: CoolDownTerms | null;
  readonly pending: { readonly terms: CoolDownTerms | null; readonly effectiveAt: Date } | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** An opening order placed inside the person's cool-down set to warn, with the losing close that started it. */
export interface CoolDownWarnedOrder {
  readonly venueClientOrderId: string;
  readonly minutes: number;
  readonly lossFillId: string;
  readonly lossAt: Date;
  readonly warnedAt: Date;
}

export interface CoolDownStore {
  get(key: CoolDownKey): Promise<CoolDownRecord | null>;
  update(key: CoolDownKey, fn: (current: CoolDownRecord | null) => CoolDownRecord): Promise<CoolDownRecord>;
  noteWarned(key: CoolDownKey, orders: readonly CoolDownWarnedOrder[]): Promise<void>;
  warned(key: CoolDownKey): Promise<readonly CoolDownWarnedOrder[]>;
}

const id = (k: CoolDownKey) => `${k.userId}\n${k.venueId}\n${k.owner}`;

export class InMemoryCoolDownStore implements CoolDownStore {
  readonly rows = new Map<string, CoolDownRecord>();
  readonly warnings = new Map<string, Map<string, CoolDownWarnedOrder>>();
  async get(key: CoolDownKey) {
    return this.rows.get(id(key)) ?? null;
  }
  async update(key: CoolDownKey, fn: (current: CoolDownRecord | null) => CoolDownRecord) {
    const next = fn(this.rows.get(id(key)) ?? null);
    this.rows.set(id(key), next);
    return next;
  }
  async noteWarned(key: CoolDownKey, orders: readonly CoolDownWarnedOrder[]) {
    let mine = this.warnings.get(id(key));
    if (!mine) this.warnings.set(id(key), (mine = new Map()));
    for (const o of orders) if (!mine.has(o.venueClientOrderId)) mine.set(o.venueClientOrderId, o);
  }
  async warned(key: CoolDownKey) {
    return [...(this.warnings.get(id(key))?.values() ?? [])];
  }
}

const Mode = z.enum(['advisory', 'blocking']);
const Row = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  mode: Mode.nullable(),
  minutes: z.number().int().nullable(),
  pending: z.boolean(),
  pending_mode: Mode.nullable(),
  pending_minutes: z.number().int().nullable(),
  pending_effective_at: z.date().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type Row = z.infer<typeof Row>;

const terms = (mode: CoolDownMode | null, minutes: number | null): CoolDownTerms | null =>
  mode === null || minutes === null ? null : { mode, minutes };

const recordOf = (r: Row): CoolDownRecord => ({
  userId: r.user_id,
  venueId: r.venue_id,
  owner: r.owner,
  active: terms(r.mode, r.minutes),
  pending:
    r.pending && r.pending_effective_at ? { terms: terms(r.pending_mode, r.pending_minutes), effectiveAt: r.pending_effective_at } : null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const WarnedRow = z.object({
  venue_client_order_id: z.string(),
  minutes: z.number().int(),
  loss_fill_id: z.string(),
  loss_at: z.date(),
  warned_at: z.date(),
});

export class SqlCoolDownStore implements CoolDownStore {
  constructor(private readonly sql: Sql) {}

  async get({ userId, venueId, owner }: CoolDownKey) {
    const rows = Row.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_cool_downs WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async update(key: CoolDownKey, fn: (current: CoolDownRecord | null) => CoolDownRecord) {
    return this.sql.begin(async (tx) => {
      const locked = Row.array().parse(
        await tx`
        SELECT * FROM trade.user_venue_cool_downs
        WHERE user_id = ${key.userId} AND venue_id = ${key.venueId} AND owner = ${key.owner}
        FOR UPDATE`,
      );
      const next = fn(locked[0] ? recordOf(locked[0]) : null);
      const a = next.active;
      const p = next.pending;
      const rows = Row.array().parse(
        await tx`
        INSERT INTO trade.user_venue_cool_downs
          (user_id, venue_id, owner, mode, minutes, pending, pending_mode, pending_minutes, pending_effective_at, created_at, updated_at)
        VALUES (${key.userId}, ${key.venueId}, ${key.owner}, ${a?.mode ?? null}, ${a?.minutes ?? null},
          ${p !== null}, ${p?.terms?.mode ?? null}, ${p?.terms?.minutes ?? null}, ${p?.effectiveAt ?? null},
          ${next.createdAt}, ${next.updatedAt})
        ON CONFLICT (user_id, venue_id, owner) DO UPDATE SET
          mode = EXCLUDED.mode,
          minutes = EXCLUDED.minutes,
          pending = EXCLUDED.pending,
          pending_mode = EXCLUDED.pending_mode,
          pending_minutes = EXCLUDED.pending_minutes,
          pending_effective_at = EXCLUDED.pending_effective_at,
          updated_at = EXCLUDED.updated_at
        RETURNING *`,
      );
      const row = rows[0];
      if (!row) throw new Error('trade.user_venue_cool_downs: the save returned no row');
      return recordOf(row);
    });
  }

  async noteWarned({ userId, venueId, owner }: CoolDownKey, orders: readonly CoolDownWarnedOrder[]) {
    for (const o of orders) {
      await this.sql`
        INSERT INTO trade.user_venue_cool_down_warnings
          (user_id, venue_id, owner, venue_client_order_id, minutes, loss_fill_id, loss_at, warned_at)
        VALUES (${userId}, ${venueId}, ${owner}, ${o.venueClientOrderId}, ${o.minutes}, ${o.lossFillId}, ${o.lossAt}, ${o.warnedAt})
        ON CONFLICT (user_id, venue_id, owner, venue_client_order_id) DO NOTHING`;
    }
  }

  async warned({ userId, venueId, owner }: CoolDownKey) {
    const rows = WarnedRow.array().parse(
      await this.sql`
      SELECT venue_client_order_id, minutes, loss_fill_id, loss_at, warned_at
      FROM trade.user_venue_cool_down_warnings
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    return rows.map((r) => ({
      venueClientOrderId: r.venue_client_order_id,
      minutes: r.minutes,
      lossFillId: r.loss_fill_id,
      lossAt: r.loss_at,
      warnedAt: r.warned_at,
    }));
  }
}

/** The TEST age door's `cool-down` subject: a waiting loosening of the owner's cool-down, made `ms` older. */
export function ageCoolDown(sql: Sql) {
  return async (owner: string, ms: number) => {
    const rows = z
      .object({ pending_effective_at: z.date() })
      .array()
      .parse(
        await sql`
          UPDATE trade.user_venue_cool_downs
          SET pending_effective_at = pending_effective_at - make_interval(secs => ${ms / 1000}),
              updated_at = updated_at - make_interval(secs => ${ms / 1000})
          WHERE owner = ${owner.toLowerCase()} AND pending
          RETURNING pending_effective_at`,
      );
    const row = rows[0];
    return row ? { pendingEffectiveAt: row.pending_effective_at.toISOString() } : null;
  };
}
