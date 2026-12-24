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
  /** The person asked for no new trades until then. */
  readonly heldUntil: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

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
  /** Everybody who asked for no new trades, until when. */
  holding(venueId: string, now: Date): Promise<readonly { readonly userId: string; readonly owner: string; readonly until: Date }[]>;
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
  held_until: z.date().nullable(),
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
  heldUntil: r.held_until,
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

const HeldRow = z.object({ user_id: z.string(), owner: z.string(), held_until: z.date() });

const EMPTY_CACHE_MS = 30_000;
const coolDownEpoch = new WeakMap<Sql, number>();

function bumpCoolDownEpoch(sql: Sql): void {
  coolDownEpoch.set(sql, (coolDownEpoch.get(sql) ?? 0) + 1);
}

export class SqlCoolDownStore implements CoolDownStore {
  private readonly emptyHolding = new Map<string, { until: number; atMs: number; epoch: number }>();

  constructor(private readonly sql: Sql) {}

  async holding(venueId: string, now: Date) {
    const epoch = coolDownEpoch.get(this.sql) ?? 0;
    const wall = Date.now();
    const nowMs = now.getTime();
    const cached = this.emptyHolding.get(venueId);
    if (cached && cached.epoch === epoch && wall < cached.until && nowMs >= cached.atMs && nowMs - cached.atMs < EMPTY_CACHE_MS) {
      return [];
    }
    const rows = HeldRow.array().parse(
      await this.sql`
      SELECT user_id, owner, held_until FROM trade.user_venue_cool_downs WHERE venue_id = ${venueId} AND held_until > ${now}`,
    );
    if (rows.length === 0 && (coolDownEpoch.get(this.sql) ?? 0) === epoch) {
      this.emptyHolding.set(venueId, { until: Date.now() + EMPTY_CACHE_MS, atMs: nowMs, epoch });
    } else {
      this.emptyHolding.delete(venueId);
    }
    return rows.map((r) => ({ userId: r.user_id, owner: r.owner, until: r.held_until }));
  }

  async get({ userId, venueId, owner }: CoolDownKey) {
    const rows = Row.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_cool_downs WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`,
    );
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async update(key: CoolDownKey, fn: (current: CoolDownRecord | null) => CoolDownRecord) {
    this.emptyHolding.delete(key.venueId);
    bumpCoolDownEpoch(this.sql);
    const saved = await this.sql.begin(async (tx) => {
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
          (user_id, venue_id, owner, mode, minutes, pending, pending_mode, pending_minutes, pending_effective_at, held_until,
           created_at, updated_at)
        VALUES (${key.userId}, ${key.venueId}, ${key.owner}, ${a?.mode ?? null}, ${a?.minutes ?? null},
          ${p !== null}, ${p?.terms?.mode ?? null}, ${p?.terms?.minutes ?? null}, ${p?.effectiveAt ?? null}, ${next.heldUntil},
          ${next.createdAt}, ${next.updatedAt})
        ON CONFLICT (user_id, venue_id, owner) DO UPDATE SET
          mode = EXCLUDED.mode,
          minutes = EXCLUDED.minutes,
          pending = EXCLUDED.pending,
          pending_mode = EXCLUDED.pending_mode,
          pending_minutes = EXCLUDED.pending_minutes,
          pending_effective_at = EXCLUDED.pending_effective_at,
          held_until = EXCLUDED.held_until,
          updated_at = EXCLUDED.updated_at
        RETURNING *`,
      );
      const row = rows[0];
      if (!row) throw new Error('trade.user_venue_cool_downs: the save returned no row');
      return recordOf(row);
    });
    this.emptyHolding.delete(key.venueId);
    bumpCoolDownEpoch(this.sql);
    return saved;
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

const inlineSchema1 = z.object({ pending_effective_at: z.date() }).array();

export function ageCoolDown(sql: Sql) {
  return async (owner: string, ms: number) => {
    const rows = inlineSchema1.parse(
      await sql`
          UPDATE trade.user_venue_cool_downs
          SET pending_effective_at = pending_effective_at - make_interval(secs => ${ms / 1000}),
              updated_at = updated_at - make_interval(secs => ${ms / 1000})
          WHERE owner = ${owner.toLowerCase()} AND pending
          RETURNING pending_effective_at`,
    );
    const row = rows[0];
    if (row) bumpCoolDownEpoch(sql);
    return row ? { pendingEffectiveAt: row.pending_effective_at.toISOString() } : null;
  };
}
