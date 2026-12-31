import { TradeError } from '../spot/types.js';
import type { ISql, Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';

export type VenueAlgoStatus = 'active' | 'sending' | 'cancelling' | 'cancelled' | 'completed' | 'failed';
export const LIVE_VENUE_ALGO_STATUSES: readonly VenueAlgoStatus[] = ['active', 'sending', 'cancelling'];

export interface VenueAlgoOrder {
  readonly id: string;
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly clientKey: string;
  readonly kind: 'twap';
  readonly spreadBps?: number;
  readonly stop?: { readonly trigger: Amount; readonly worst: Amount };
  readonly varySize?: boolean;
  readonly paused?: boolean;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly totalQty: Amount;
  readonly durationMs: number;
  readonly sliceIntervalMs: number;
  readonly lotSize: Amount;
  readonly plan: readonly Amount[];
  readonly nextSlice: number;
  readonly limitPrice: Amount | null;
  readonly triggerPrice: Amount | null;
  readonly triggerAbove: boolean | null;
  readonly triggeredAt: Date | null;
  readonly agentAddress: string;
  readonly region: string;
  readonly status: VenueAlgoStatus;
  readonly failure: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface VenueAlgoChange {
  readonly paused?: boolean;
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
  settleSpread(userId: string, owner: string, clientKey: string): Promise<string | null>;
  createOnce(row: VenueAlgoOrder): Promise<VenueAlgoOrder>;
  get(userId: string, id: string): Promise<VenueAlgoOrder | null>;
  byClientKey(userId: string, owner: string, clientKey: string): Promise<VenueAlgoOrder | null>;
  listForUser(userId: string): Promise<readonly VenueAlgoOrder[]>;
  live(): Promise<readonly VenueAlgoOrder[]>;
  update(seen: VenueAlgoOrder, change: VenueAlgoChange, at: Date): Promise<VenueAlgoOrder | null>;
}

function applied(row: VenueAlgoOrder, change: VenueAlgoChange, at: Date): VenueAlgoOrder {
  return {
    ...row,
    paused: change.paused ?? row.paused ?? false,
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

const withdrawn = () => new TradeError('That spread was never started. Review a new order.', 'trade.algo_bad_state');
const identity = (userId: string, owner: string, clientKey: string) => JSON.stringify([userId, owner, clientKey]);

export class InMemoryVenueAlgoStore implements VenueAlgoStore {
  readonly rows = new Map<string, VenueAlgoOrder>();
  private readonly withdrawn = new Set<string>();
  async settleSpread(userId: string, owner: string, clientKey: string) {
    for (const r of this.rows.values())
      if (r.userId === userId && r.owner === owner && r.clientKey === clientKey) return r.spreadBps === undefined ? null : r.id;
    this.withdrawn.add(identity(userId, owner, clientKey));
    return null;
  }
  async createOnce(row: VenueAlgoOrder) {
    if (row.spreadBps !== undefined && this.withdrawn.has(identity(row.userId, row.owner, row.clientKey))) throw withdrawn();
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
    const when = at.getTime() > r.updatedAt.getTime() ? at : new Date(r.updatedAt.getTime() + 1);
    const next = applied(r, change, when);
    this.rows.set(r.id, next);
    return next;
  }
}

const Row = z.object({
  id: z.string(),
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  client_key: z.string(),
  kind: z.literal('twap'),
  spread_bps: z.number().int().nullable(),
  spread_stop: z.string().nullable(),
  spread_worst: z.string().nullable(),
  vary_size: z.boolean(),
  paused: z.boolean(),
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
  if ((r.spread_stop === null) !== (r.spread_worst === null)) throw new Error('Incomplete spread stop');
  return {
    id: r.id,
    userId: r.user_id,
    venueId: r.venue_id,
    owner: r.owner,
    clientKey: r.client_key,
    kind: r.kind,
    ...(r.spread_stop === null || r.spread_worst === null
      ? {}
      : { stop: { trigger: parseAmount(r.spread_stop), worst: parseAmount(r.spread_worst) } }),
    ...(r.spread_bps === null ? {} : { spreadBps: r.spread_bps, varySize: r.vary_size, paused: r.paused }),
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

  // Serialize only these two decisions for this one instruction. Once the browser hears "never started",
  // a request still on the wire must not be able to create it.
  async settleSpread(userId: string, owner: string, clientKey: string) {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${identity(userId, owner, clientKey)}, 0))`;
      const rows = rowsOf(
        await tx`SELECT * FROM trade.user_venue_algo_orders
        WHERE user_id = ${userId} AND owner = ${owner} AND client_key = ${clientKey} AND spread_bps IS NOT NULL`,
      );
      if (rows[0]) return rows[0].id;
      await tx`INSERT INTO trade.withdrawn_spread_starts (user_id,owner,client_key)
        VALUES (${userId},${owner},${clientKey}) ON CONFLICT DO NOTHING`;
      return null;
    });
  }

  async createOnce(p: VenueAlgoOrder) {
    if (p.spreadBps === undefined) return this.insert(this.sql, p);
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${identity(p.userId, p.owner, p.clientKey)}, 0))`;
      const closed = await tx`SELECT 1 FROM trade.withdrawn_spread_starts
        WHERE user_id = ${p.userId} AND owner = ${p.owner} AND client_key = ${p.clientKey}`;
      if (closed.length) throw withdrawn();
      return this.insert(tx, p);
    });
  }

  private async insert(sql: ISql, p: VenueAlgoOrder) {
    await sql`
      INSERT INTO trade.user_venue_algo_orders
        (id, user_id, venue_id, owner, client_key, kind, symbol, side, total_qty, duration_ms, slice_interval_ms, lot_size,
         plan, next_slice, limit_price, trigger_price, trigger_above, triggered_at, agent_address, region, status, created_at, updated_at, spread_bps, vary_size, spread_stop, spread_worst)
      VALUES (${p.id}, ${p.userId}, ${p.venueId}, ${p.owner}, ${p.clientKey}, ${p.kind}, ${p.symbol}, ${p.side},
        ${formatAmount(p.totalQty)}, ${p.durationMs}, ${p.sliceIntervalMs}, ${formatAmount(p.lotSize)},
        ${sql.json(p.plan.map((q) => formatAmount(q)))}, ${p.nextSlice}, ${fmt(p.limitPrice)}, ${fmt(p.triggerPrice)},
        ${p.triggerAbove}, ${p.triggeredAt}, ${p.agentAddress}, ${p.region}, ${p.status}, ${p.createdAt}, ${p.updatedAt}, ${p.spreadBps ?? null}, ${p.varySize ?? false}, ${fmt(p.stop?.trigger ?? null)}, ${fmt(p.stop?.worst ?? null)})
      ON CONFLICT DO NOTHING`;
    const rows = rowsOf(
      await sql`SELECT * FROM trade.user_venue_algo_orders WHERE user_id = ${p.userId} AND owner = ${p.owner} AND client_key = ${p.clientKey}`,
    );
    const stored = rows[0];
    if (!stored) throw new Error(`trade.user_venue_algo_orders: the order ${p.clientKey} was neither stored nor found`);
    return stored;
  }

  async get(userId: string, id: string) {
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
      SET status = ${next.status}, paused = ${next.paused ?? false}, total_qty = ${formatAmount(next.totalQty)},
          plan = ${this.sql.json(next.plan.map((q) => formatAmount(q)))}, next_slice = ${next.nextSlice},
          trigger_price = ${fmt(next.triggerPrice)}, trigger_above = ${next.triggerAbove}, triggered_at = ${next.triggeredAt}, failure = ${next.failure},
          updated_at = GREATEST(${at}, updated_at + interval '1 millisecond')
      WHERE id = ${seen.id} AND status = ${seen.status} AND updated_at = ${seen.updatedAt}
      RETURNING *`,
    );
    return rows[0] ?? null;
  }
}
