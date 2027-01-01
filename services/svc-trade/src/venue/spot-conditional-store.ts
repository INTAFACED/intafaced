import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';

export type SpotConditionalKind = 'stop_limit' | 'stop_market' | 'oco' | 'bracket' | 'oto' | 'gtd';
export type SpotConditionalStatus =
  'entry' | 'placing' | 'open' | 'armed' | 'firing' | 'cancelling' | 'fired' | 'filled' | 'failed' | 'cancelled' | 'expired';

const LIVE_SPOT_STATUSES: readonly SpotConditionalStatus[] = ['entry', 'placing', 'open', 'armed', 'firing', 'cancelling'];

export interface SpotConditional {
  readonly id: string;
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly clientKey: string;
  readonly kind: SpotConditionalKind;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: Amount;
  readonly triggerPrice: Amount | null;
  readonly limitPrice: Amount | null;
  readonly takeProfitPrice: Amount | null;
  readonly entryPrice: Amount | null;
  readonly entryTif: 'GTC' | 'IOC' | null;
  readonly closePrice: Amount | null;
  readonly exitQuantity: Amount | null;
  readonly expireAt: Date | null;
  readonly agentAddress: string;
  readonly region: string;
  readonly status: SpotConditionalStatus;
  readonly failure: string | null;
  readonly cancelReason: string | null;
  readonly firedAt: Date | null;
  readonly createdAt: Date;
  /** When its prices were last set. */
  readonly termsAt: Date;
  /** How much of the coin it left without a stop when it gave up. Null: none, or it has not. */
  readonly unprotected?: Amount | null;
}

export interface MoveExtra {
  readonly failure?: string;
  readonly cancelReason?: string;
  readonly firedAt?: Date;
  readonly exitQuantity?: Amount;
  readonly unprotected?: Amount | null;
  readonly whilePriced?: { readonly trigger: Amount | null; readonly limit: Amount | null };
  readonly unlessCancelAsked?: boolean;
}

export interface SpotConditionalStore {
  createOnce(row: SpotConditional): Promise<SpotConditional>;
  get(userId: string, id: string): Promise<SpotConditional | null>;
  listForOwner(userId: string, owner: string): Promise<readonly SpotConditional[]>;
  listForUser(userId: string): Promise<readonly SpotConditional[]>;
  live(): Promise<readonly SpotConditional[]>;
  move(id: string, from: SpotConditionalStatus, to: SpotConditionalStatus, at: Date, extra?: MoveExtra): Promise<boolean>;
  reprice(id: string, status: SpotConditionalStatus, trigger: Amount, limit: Amount | null, at: Date): Promise<boolean>;
  /** Those that gave up with something left, of which their person hasn't heard. */
  untoldFailures(): Promise<readonly SpotConditional[]>;
  markTold(id: string, at: Date): Promise<void>;
}

export class InMemorySpotConditionalStore implements SpotConditionalStore {
  readonly rows = new Map<string, SpotConditional>();
  private readonly told = new Set<string>();
  async createOnce(row: SpotConditional) {
    for (const r of this.rows.values()) if (r.userId === row.userId && r.owner === row.owner && r.clientKey === row.clientKey) return r;
    this.rows.set(row.id, row);
    return row;
  }
  async get(userId: string, id: string) {
    const r = this.rows.get(id);
    return r && r.userId === userId ? r : null;
  }
  async listForOwner(userId: string, owner: string) {
    return [...this.rows.values()].filter((r) => r.userId === userId && r.owner === owner);
  }
  async listForUser(userId: string) {
    return [...this.rows.values()].filter((r) => r.userId === userId);
  }
  async live() {
    return [...this.rows.values()].filter((r) => LIVE_SPOT_STATUSES.includes(r.status));
  }
  async move(id: string, from: SpotConditionalStatus, to: SpotConditionalStatus, _at: Date, extra: MoveExtra = {}) {
    const r = this.rows.get(id);
    if (!r || r.status !== from) return false;
    const priced = extra.whilePriced;
    if (priced && (r.triggerPrice !== priced.trigger || r.limitPrice !== priced.limit)) return false;
    if (extra.unlessCancelAsked && r.cancelReason !== null) return false;
    this.rows.set(id, {
      ...r,
      status: to,
      failure: extra.failure ?? r.failure,
      cancelReason: extra.cancelReason ?? r.cancelReason,
      firedAt: extra.firedAt ?? r.firedAt,
      exitQuantity: r.exitQuantity ?? extra.exitQuantity ?? null,
      unprotected: extra.unprotected ?? r.unprotected ?? null,
    });
    return true;
  }
  async untoldFailures() {
    return [...this.rows.values()].filter((r) => r.status === 'failed' && (r.unprotected ?? ZERO) !== ZERO && !this.told.has(r.id));
  }
  async markTold(id: string) {
    this.told.add(id);
  }
  async reprice(id: string, status: SpotConditionalStatus, trigger: Amount, limit: Amount | null, at: Date) {
    const r = this.rows.get(id);
    if (!r || r.status !== status) return false;
    const termsAt = r.triggerPrice === trigger && r.limitPrice === limit ? r.termsAt : at;
    this.rows.set(id, { ...r, triggerPrice: trigger, limitPrice: limit, termsAt });
    return true;
  }
}

const when = z.union([z.date(), z.string()]).transform((v) => (v instanceof Date ? v : new Date(v)));
const SpotRow = z.object({
  id: z.string(),
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  client_key: z.string(),
  kind: z.enum(['stop_limit', 'stop_market', 'oco', 'bracket', 'oto', 'gtd']),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  quantity: z.string(),
  trigger_price: z.string().nullable(),
  limit_price: z.string().nullable(),
  take_profit_price: z.string().nullable(),
  entry_price: z.string().nullable(),
  entry_tif: z.enum(['GTC', 'IOC']).nullable(),
  close_price: z.string().nullable(),
  exit_quantity: z.string().nullable(),
  expire_at: when.nullable(),
  agent_address: z.string(),
  region: z.string(),
  status: z.enum(['entry', 'placing', 'open', 'armed', 'firing', 'cancelling', 'fired', 'filled', 'failed', 'cancelled', 'expired']),
  failure: z.string().nullable(),
  cancel_reason: z.string().nullable(),
  fired_at: when.nullable(),
  created_at: when,
  updated_at: when,
  terms_at: when.nullable(),
  unprotected: z.string().nullable(),
});
type Row = z.infer<typeof SpotRow>;

const amountOrNull = (v: string | null) => (v === null ? null : parseAmount(v));
const fmt = (v: Amount | null) => (v === null ? null : formatAmount(v));

function fromRow(r: Row): SpotConditional {
  return {
    id: r.id,
    userId: r.user_id,
    venueId: r.venue_id,
    owner: r.owner,
    clientKey: r.client_key,
    kind: r.kind,
    symbol: r.symbol,
    side: r.side,
    quantity: parseAmount(r.quantity),
    triggerPrice: amountOrNull(r.trigger_price),
    limitPrice: amountOrNull(r.limit_price),
    takeProfitPrice: amountOrNull(r.take_profit_price),
    entryPrice: amountOrNull(r.entry_price),
    entryTif: r.entry_tif,
    closePrice: amountOrNull(r.close_price),
    exitQuantity: amountOrNull(r.exit_quantity),
    expireAt: r.expire_at,
    agentAddress: r.agent_address,
    region: r.region,
    status: r.status,
    failure: r.failure,
    cancelReason: r.cancel_reason,
    firedAt: r.fired_at,
    createdAt: r.created_at,
    termsAt: r.terms_at ?? r.updated_at,
    unprotected: amountOrNull(r.unprotected),
  };
}

export class SqlSpotConditionalStore implements SpotConditionalStore {
  constructor(private readonly sql: Sql) {}

  async createOnce(p: SpotConditional) {
    await this.sql`
      INSERT INTO trade.user_venue_spot_conditionals
        (id, user_id, venue_id, owner, client_key, kind, symbol, side, quantity, trigger_price, limit_price, take_profit_price,
         entry_price, entry_tif, close_price, exit_quantity, expire_at, agent_address, region, status, created_at, updated_at)
      VALUES (${p.id}, ${p.userId}, ${p.venueId}, ${p.owner}, ${p.clientKey}, ${p.kind}, ${p.symbol}, ${p.side},
        ${formatAmount(p.quantity)}, ${fmt(p.triggerPrice)}, ${fmt(p.limitPrice)}, ${fmt(p.takeProfitPrice)}, ${fmt(p.entryPrice)},
        ${p.entryTif}, ${fmt(p.closePrice)}, ${fmt(p.exitQuantity)}, ${p.expireAt}, ${p.agentAddress}, ${p.region}, ${p.status},
        ${p.createdAt}, ${p.createdAt})
      ON CONFLICT (user_id, owner, client_key) DO NOTHING`;
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_spot_conditionals
      WHERE user_id = ${p.userId} AND owner = ${p.owner} AND client_key = ${p.clientKey}`;
    return fromRow(rows[0]!);
  }

  async get(userId: string, id: string) {
    const rows = await this.sql<Row[]>`SELECT * FROM trade.user_venue_spot_conditionals WHERE user_id = ${userId} AND id = ${id}`;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async listForOwner(userId: string, owner: string) {
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_spot_conditionals WHERE user_id = ${userId} AND owner = ${owner} ORDER BY created_at, id`;
    return rows.map(fromRow);
  }

  async listForUser(userId: string) {
    const rows = SpotRow.array().parse(
      await this.sql`SELECT * FROM trade.user_venue_spot_conditionals WHERE user_id = ${userId} ORDER BY created_at, id`,
    );
    return rows.map(fromRow);
  }

  async live() {
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_spot_conditionals
      WHERE status IN ('entry', 'placing', 'open', 'armed', 'firing', 'cancelling') ORDER BY created_at, id`;
    return rows.map(fromRow);
  }

  async move(id: string, from: SpotConditionalStatus, to: SpotConditionalStatus, at: Date, extra: MoveExtra = {}) {
    const rows = await this.sql`
      UPDATE trade.user_venue_spot_conditionals
      SET status = ${to}, updated_at = ${at},
          failure = COALESCE(${extra.failure ?? null}, failure),
          cancel_reason = COALESCE(${extra.cancelReason ?? null}, cancel_reason),
          fired_at = COALESCE(${extra.firedAt ?? null}, fired_at),
          unprotected = COALESCE(${fmt(extra.unprotected ?? null)}, unprotected),
          exit_quantity = COALESCE(exit_quantity, ${extra.exitQuantity === undefined ? null : formatAmount(extra.exitQuantity)})
      WHERE id = ${id} AND status = ${from}
        AND (${extra.whilePriced === undefined}::boolean
          OR (trigger_price IS NOT DISTINCT FROM ${fmt(extra.whilePriced?.trigger ?? null)}::numeric
            AND limit_price IS NOT DISTINCT FROM ${fmt(extra.whilePriced?.limit ?? null)}::numeric))
        AND (${extra.unlessCancelAsked !== true}::boolean OR cancel_reason IS NULL)
      RETURNING id`;
    return rows.length === 1;
  }

  async reprice(id: string, status: SpotConditionalStatus, trigger: Amount, limit: Amount | null, at: Date) {
    const rows = await this.sql`
      UPDATE trade.user_venue_spot_conditionals
      SET trigger_price = ${formatAmount(trigger)}, limit_price = ${fmt(limit)}, updated_at = ${at}
      WHERE id = ${id} AND status = ${status}
      RETURNING id`;
    return rows.length === 1;
  }

  async untoldFailures() {
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_spot_conditionals
      WHERE status = 'failed' AND unprotected IS NOT NULL AND told_at IS NULL ORDER BY updated_at, id LIMIT 100`;
    return rows.map(fromRow);
  }

  async markTold(id: string, at: Date) {
    await this.sql`UPDATE trade.user_venue_spot_conditionals SET told_at = ${at} WHERE id = ${id} AND told_at IS NULL`;
  }
}
