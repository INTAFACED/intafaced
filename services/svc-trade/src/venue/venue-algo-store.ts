import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';

/**
 * A TWAP on the person's own venue account, run by our engine (J-cex-spot-15 #6; src/venue/venue-algo.ts), held in
 * `trade.user_venue_algo_orders` (drizzle/20261129080000_user_venue_algo_orders.sql). No balance, no post.
 *
 * States: `active` while it waits for its trigger or its next due slice; `sending` while one worker has claimed the due
 * slice before signing and sending it; `cancelling` when a cancel arrived while a claimed slice was already `sending`. It
 * ends `cancelled`, `completed` (every slice sent) or `failed` (the venue refused a slice, or the person may no longer
 * trade), once. Each slice is immediate-or-cancel, so nothing rests on the venue for a cancel to find.
 */
export type VenueAlgoStatus = 'active' | 'sending' | 'cancelling' | 'cancelled' | 'completed' | 'failed';
export const LIVE_VENUE_ALGO_STATUSES: readonly VenueAlgoStatus[] = ['active', 'sending', 'cancelling'];

export interface VenueAlgoOrder {
  readonly id: string;
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly clientKey: string;
  readonly kind: 'twap';
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly totalQty: Amount;
  readonly durationMs: number;
  readonly sliceIntervalMs: number;
  readonly lotSize: Amount;
  /** Each slice's planned size; slices before `nextSlice` were sent under their keys. */
  readonly plan: readonly Amount[];
  readonly nextSlice: number;
  readonly limitPrice: Amount | null;
  readonly triggerPrice: Amount | null;
  /** Whether the trigger sat above the last trade it was judged on: reached when the last trade rises to it. */
  readonly triggerAbove: boolean | null;
  readonly triggeredAt: Date | null;
  readonly agentAddress: string;
  readonly region: string;
  readonly status: VenueAlgoStatus;
  readonly failure: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What one write changes on a live order; the rest stays as it was. */
export interface VenueAlgoChange {
  readonly status?: VenueAlgoStatus;
  readonly totalQty?: Amount;
  readonly plan?: readonly Amount[];
  readonly nextSlice?: number;
  readonly triggerPrice?: Amount;
  readonly triggerAbove?: boolean;
  readonly triggeredAt?: Date;
  readonly failure?: string;
}

export interface VenueAlgoStore {
  /** Inserts the order, or returns the one already stored under its `(userId, owner, clientKey)`. */
  createOnce(row: VenueAlgoOrder): Promise<VenueAlgoOrder>;
  get(userId: string, id: string): Promise<VenueAlgoOrder | null>;
  /** The order stored under the person's client algo id on one venue account, whatever its state. */
  byClientKey(userId: string, owner: string, clientKey: string): Promise<VenueAlgoOrder | null>;
  listForUser(userId: string): Promise<readonly VenueAlgoOrder[]>;
  /** Every order still live, oldest first (the engine's work). */
  live(): Promise<readonly VenueAlgoOrder[]>;
  /**
   * Applies `change` while the order is still exactly as `seen` left it (its status and its `updatedAt`), and answers
   * the order after it; null when it moved on: of two writers on one order, one wins and the other does nothing.
   */
  update(seen: VenueAlgoOrder, change: VenueAlgoChange, at: Date): Promise<VenueAlgoOrder | null>;
}

function applied(row: VenueAlgoOrder, change: VenueAlgoChange, at: Date): VenueAlgoOrder {
  return {
    ...row,
    status: change.status ?? row.status,
    totalQty: change.totalQty ?? row.totalQty,
    plan: change.plan ?? row.plan,
    nextSlice: change.nextSlice ?? row.nextSlice,
    triggerPrice: change.triggerPrice ?? row.triggerPrice,
    triggerAbove: change.triggerAbove ?? row.triggerAbove,
    triggeredAt: change.triggeredAt ?? row.triggeredAt,
    failure: change.failure ?? row.failure,
    updatedAt: at,
  };
}

export class InMemoryVenueAlgoStore implements VenueAlgoStore {
  readonly rows = new Map<string, VenueAlgoOrder>();
  async createOnce(row: VenueAlgoOrder) {
    for (const r of this.rows.values()) if (r.userId === row.userId && r.owner === row.owner && r.clientKey === row.clientKey) return r;
    this.rows.set(row.id, row);
    return row;
  }
  async get(userId: string, id: string) {
    const r = this.rows.get(id);
    return r && r.userId === userId ? r : null;
  }
  async byClientKey(userId: string, owner: string, clientKey: string) {
    for (const r of this.rows.values()) if (r.userId === userId && r.owner === owner && r.clientKey === clientKey) return r;
    return null;
  }
  async listForUser(userId: string) {
    return [...this.rows.values()].filter((r) => r.userId === userId);
  }
  async live() {
    return [...this.rows.values()].filter((r) => LIVE_VENUE_ALGO_STATUSES.includes(r.status));
  }
  async update(seen: VenueAlgoOrder, change: VenueAlgoChange, at: Date) {
    const r = this.rows.get(seen.id);
    if (!r || r.status !== seen.status || r.updatedAt.getTime() !== seen.updatedAt.getTime()) return null;
    // A time that does not move would let a second writer on the same `seen` win too.
    const when = at.getTime() > r.updatedAt.getTime() ? at : new Date(r.updatedAt.getTime() + 1);
    const next = applied(r, change, when);
    this.rows.set(r.id, next);
    return next;
  }
}

/** One row as Postgres answers it: numerics and bigints as text, the plan as a JSON array of decimal strings. */
const Row = z.object({
  id: z.string(),
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  client_key: z.string(),
  kind: z.literal('twap'),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  total_qty: z.string(),
  duration_ms: z.union([z.string(), z.number()]),
  slice_interval_ms: z.union([z.string(), z.number()]),
  lot_size: z.string(),
  plan: z.array(z.string()),
  next_slice: z.number().int(),
  limit_price: z.string().nullable(),
  trigger_price: z.string().nullable(),
  trigger_above: z.boolean().nullable(),
  triggered_at: z.date().nullable(),
  agent_address: z.string(),
  region: z.string(),
  status: z.enum(['active', 'sending', 'cancelling', 'cancelled', 'completed', 'failed']),
  failure: z.string().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type Row = z.infer<typeof Row>;
const rowsOf = (rows: unknown) => Row.array().parse(rows).map(fromRow);

const amountOrNull = (v: string | null) => (v === null ? null : parseAmount(v));
const fmt = (v: Amount | null) => (v === null ? null : formatAmount(v));

function fromRow(r: Row): VenueAlgoOrder {
  return {
    id: r.id,
    userId: r.user_id,
    venueId: r.venue_id,
    owner: r.owner,
    clientKey: r.client_key,
    kind: r.kind,
    symbol: r.symbol,
    side: r.side,
    totalQty: parseAmount(r.total_qty),
    durationMs: Number(r.duration_ms),
    sliceIntervalMs: Number(r.slice_interval_ms),
    lotSize: parseAmount(r.lot_size),
    plan: r.plan.map((q) => parseAmount(q)),
    nextSlice: r.next_slice,
    limitPrice: amountOrNull(r.limit_price),
    triggerPrice: amountOrNull(r.trigger_price),
    triggerAbove: r.trigger_above,
    triggeredAt: r.triggered_at,
    agentAddress: r.agent_address,
    region: r.region,
    status: r.status,
    failure: r.failure,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class SqlVenueAlgoStore implements VenueAlgoStore {
  constructor(private readonly sql: Sql) {}

  async createOnce(p: VenueAlgoOrder) {
    await this.sql`
      INSERT INTO trade.user_venue_algo_orders
        (id, user_id, venue_id, owner, client_key, kind, symbol, side, total_qty, duration_ms, slice_interval_ms, lot_size,
         plan, next_slice, limit_price, trigger_price, trigger_above, triggered_at, agent_address, region, status, created_at, updated_at)
      VALUES (${p.id}, ${p.userId}, ${p.venueId}, ${p.owner}, ${p.clientKey}, ${p.kind}, ${p.symbol}, ${p.side},
        ${formatAmount(p.totalQty)}, ${p.durationMs}, ${p.sliceIntervalMs}, ${formatAmount(p.lotSize)},
        ${this.sql.json(p.plan.map((q) => formatAmount(q)))}, ${p.nextSlice}, ${fmt(p.limitPrice)}, ${fmt(p.triggerPrice)},
        ${p.triggerAbove}, ${p.triggeredAt}, ${p.agentAddress}, ${p.region}, ${p.status}, ${p.createdAt}, ${p.updatedAt})
      ON CONFLICT DO NOTHING`;
    const rows = rowsOf(
      await this
        .sql`SELECT * FROM trade.user_venue_algo_orders WHERE user_id = ${p.userId} AND owner = ${p.owner} AND client_key = ${p.clientKey}`,
    );
    const stored = rows[0];
    if (!stored) throw new Error(`trade.user_venue_algo_orders: the order ${p.clientKey} was neither stored nor found`);
    return stored;
  }

  async get(userId: string, id: string) {
    // An id that is not a uuid names no order here (an order on our own book has another id).
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    const rows = rowsOf(await this.sql`SELECT * FROM trade.user_venue_algo_orders WHERE user_id = ${userId} AND id = ${id}`);
    return rows[0] ?? null;
  }

  async byClientKey(userId: string, owner: string, clientKey: string) {
    const rows = rowsOf(
      await this
        .sql`SELECT * FROM trade.user_venue_algo_orders WHERE user_id = ${userId} AND owner = ${owner} AND client_key = ${clientKey}`,
    );
    return rows[0] ?? null;
  }

  async listForUser(userId: string) {
    return rowsOf(await this.sql`SELECT * FROM trade.user_venue_algo_orders WHERE user_id = ${userId} ORDER BY created_at, id`);
  }

  async live() {
    return rowsOf(
      await this
        .sql`SELECT * FROM trade.user_venue_algo_orders WHERE status IN ('active', 'sending', 'cancelling') ORDER BY created_at, id`,
    );
  }

  async update(seen: VenueAlgoOrder, change: VenueAlgoChange, at: Date) {
    const next = applied(seen, change, at);
    const rows = rowsOf(
      await this.sql`
      UPDATE trade.user_venue_algo_orders
      SET status = ${next.status}, total_qty = ${formatAmount(next.totalQty)},
          plan = ${this.sql.json(next.plan.map((q) => formatAmount(q)))}, next_slice = ${next.nextSlice},
          trigger_price = ${fmt(next.triggerPrice)}, trigger_above = ${next.triggerAbove}, triggered_at = ${next.triggeredAt}, failure = ${next.failure},
          updated_at = GREATEST(${at}, updated_at + interval '1 millisecond')
      WHERE id = ${seen.id} AND status = ${seen.status} AND updated_at = ${seen.updatedAt}
      RETURNING *`,
    );
    return rows[0] ?? null;
  }
}
