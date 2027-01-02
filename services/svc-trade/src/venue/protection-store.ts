import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';

export type EngineProtectionStatus = 'armed' | 'firing' | 'fired' | 'failed' | 'cancelled';

export interface EngineProtection {
  readonly id: string;
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly clientKey: string;
  readonly symbol: string;
  readonly kind: 'stop_market' | 'trailing_stop';
  readonly side: 'buy' | 'sell';
  readonly quantity: Amount;
  readonly triggerSource: 'mark' | 'index';
  readonly triggerPrice: Amount | null;
  readonly trailingDistance: Amount | null;
  readonly bestPrice: Amount | null;
  readonly agentAddress: string;
  readonly region: string;
  readonly status: EngineProtectionStatus;
  readonly failure: string | null;
  /** How much stood open without it when it gave up. */
  readonly unprotected?: Amount | null;
  readonly cancelReason: string | null;
  readonly firedAt: Date | null;
  readonly createdAt: Date;
}

export interface EndedWith {
  readonly failure?: string;
  readonly unprotected?: Amount;
  readonly cancelReason?: string;
  readonly firedAt?: Date;
}

export interface EngineProtectionStore {
  createOnce(p: EngineProtection): Promise<EngineProtection>;
  get(userId: string, id: string): Promise<EngineProtection | null>;
  listForOwner(userId: string, owner: string): Promise<readonly EngineProtection[]>;
  listForUser(userId: string): Promise<readonly EngineProtection[]>;
  live(): Promise<readonly EngineProtection[]>;
  setBest(id: string, best: Amount, at: Date): Promise<void>;
  note(id: string, failure: string | null, at: Date): Promise<void>;
  move(id: string, from: EngineProtectionStatus, to: EngineProtectionStatus, at: Date, extra?: EndedWith): Promise<boolean>;
  /** Those that gave up and left something open, until their person was told. */
  untoldFailures(): Promise<readonly EngineProtection[]>;
  markTold(id: string, at: Date): Promise<void>;
}

export class InMemoryEngineProtectionStore implements EngineProtectionStore {
  readonly rows = new Map<string, EngineProtection>();
  private readonly told = new Set<string>();
  async createOnce(p: EngineProtection) {
    for (const r of this.rows.values()) if (r.userId === p.userId && r.clientKey === p.clientKey) return r;
    this.rows.set(p.id, p);
    return p;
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
    return [...this.rows.values()].filter((r) => r.status === 'armed' || r.status === 'firing');
  }
  async setBest(id: string, best: Amount) {
    const r = this.rows.get(id);
    if (r && r.status === 'armed') this.rows.set(id, { ...r, bestPrice: best });
  }
  async note(id: string, failure: string | null) {
    const r = this.rows.get(id);
    if (r && r.status === 'firing') this.rows.set(id, { ...r, failure });
  }
  async move(id: string, from: EngineProtectionStatus, to: EngineProtectionStatus, _at: Date, extra: EndedWith = {}) {
    const r = this.rows.get(id);
    if (!r || r.status !== from) return false;
    this.rows.set(id, {
      ...r,
      status: to,
      failure: extra.failure ?? r.failure,
      unprotected: extra.unprotected ?? r.unprotected ?? null,
      cancelReason: extra.cancelReason ?? r.cancelReason,
      firedAt: extra.firedAt ?? r.firedAt,
    });
    return true;
  }
  async untoldFailures() {
    return [...this.rows.values()].filter((r) => r.status === 'failed' && r.unprotected && !this.told.has(r.id));
  }
  async markTold(id: string) {
    this.told.add(id);
  }
}

const when = z.union([z.date(), z.string()]).transform((v) => (v instanceof Date ? v : new Date(v)));
const ProtectionRow = z.object({
  id: z.string(),
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  client_key: z.string(),
  symbol: z.string(),
  kind: z.enum(['stop_market', 'trailing_stop']),
  side: z.enum(['buy', 'sell']),
  quantity: z.string(),
  trigger_source: z.enum(['mark', 'index']),
  trigger_price: z.string().nullable(),
  trailing_distance: z.string().nullable(),
  best_price: z.string().nullable(),
  agent_address: z.string(),
  region: z.string(),
  status: z.enum(['armed', 'firing', 'fired', 'failed', 'cancelled']),
  failure: z.string().nullable(),
  unprotected: z.string().nullable(),
  cancel_reason: z.string().nullable(),
  fired_at: when.nullable(),
  created_at: when,
});
type Row = z.infer<typeof ProtectionRow>;

const amountOrNull = (v: string | null) => (v === null ? null : parseAmount(v));

function fromRow(r: Row): EngineProtection {
  return {
    id: r.id,
    userId: r.user_id,
    venueId: r.venue_id,
    owner: r.owner,
    clientKey: r.client_key,
    symbol: r.symbol,
    kind: r.kind,
    side: r.side,
    quantity: parseAmount(r.quantity),
    triggerSource: r.trigger_source,
    triggerPrice: amountOrNull(r.trigger_price),
    trailingDistance: amountOrNull(r.trailing_distance),
    bestPrice: amountOrNull(r.best_price),
    agentAddress: r.agent_address,
    region: r.region,
    status: r.status,
    failure: r.failure,
    unprotected: amountOrNull(r.unprotected),
    cancelReason: r.cancel_reason,
    firedAt: r.fired_at,
    createdAt: r.created_at,
  };
}

const fmt = (v: Amount | null) => (v === null ? null : formatAmount(v));

export class SqlEngineProtectionStore implements EngineProtectionStore {
  constructor(private readonly sql: Sql) {}

  async createOnce(p: EngineProtection) {
    await this.sql`
      INSERT INTO trade.user_venue_engine_protections
        (id, user_id, venue_id, owner, client_key, symbol, kind, side, quantity, trigger_source, trigger_price,
         trailing_distance, best_price, agent_address, region, status, created_at, updated_at)
      VALUES (${p.id}, ${p.userId}, ${p.venueId}, ${p.owner}, ${p.clientKey}, ${p.symbol}, ${p.kind}, ${p.side},
        ${formatAmount(p.quantity)}, ${p.triggerSource}, ${fmt(p.triggerPrice)}, ${fmt(p.trailingDistance)}, ${fmt(p.bestPrice)},
        ${p.agentAddress}, ${p.region}, ${p.status}, ${p.createdAt}, ${p.createdAt})
      ON CONFLICT (user_id, client_key) DO NOTHING`;
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_engine_protections WHERE user_id = ${p.userId} AND client_key = ${p.clientKey}`;
    return fromRow(rows[0]!);
  }

  async get(userId: string, id: string) {
    const rows = await this.sql<Row[]>`SELECT * FROM trade.user_venue_engine_protections WHERE user_id = ${userId} AND id = ${id}`;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async listForOwner(userId: string, owner: string) {
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_engine_protections WHERE user_id = ${userId} AND owner = ${owner} ORDER BY created_at, id`;
    return rows.map(fromRow);
  }

  async listForUser(userId: string) {
    const rows = ProtectionRow.array().parse(
      await this.sql`SELECT * FROM trade.user_venue_engine_protections WHERE user_id = ${userId} ORDER BY created_at, id`,
    );
    return rows.map(fromRow);
  }

  async live() {
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_engine_protections WHERE status IN ('armed', 'firing') ORDER BY created_at, id`;
    return rows.map(fromRow);
  }

  async setBest(id: string, best: Amount, at: Date) {
    await this.sql`
      UPDATE trade.user_venue_engine_protections SET best_price = ${formatAmount(best)}, updated_at = ${at}
      WHERE id = ${id} AND status = 'armed'`;
  }

  async note(id: string, failure: string | null, at: Date) {
    await this.sql`
      UPDATE trade.user_venue_engine_protections SET failure = ${failure}, updated_at = ${at}
      WHERE id = ${id} AND status = 'firing'`;
  }

  async move(id: string, from: EngineProtectionStatus, to: EngineProtectionStatus, at: Date, extra: EndedWith = {}) {
    const rows = await this.sql`
      UPDATE trade.user_venue_engine_protections
      SET status = ${to}, updated_at = ${at},
          failure = COALESCE(${extra.failure ?? null}, failure),
          unprotected = COALESCE(${fmt(extra.unprotected ?? null)}, unprotected),
          cancel_reason = COALESCE(${extra.cancelReason ?? null}, cancel_reason),
          fired_at = COALESCE(${extra.firedAt ?? null}, fired_at)
      WHERE id = ${id} AND status = ${from}
      RETURNING id`;
    return rows.length === 1;
  }

  async untoldFailures() {
    const rows = await this.sql<Row[]>`
      SELECT * FROM trade.user_venue_engine_protections
      WHERE status = 'failed' AND unprotected IS NOT NULL AND told_at IS NULL ORDER BY updated_at, id LIMIT 100`;
    return ProtectionRow.array().parse(rows).map(fromRow);
  }

  async markTold(id: string, at: Date) {
    await this.sql`UPDATE trade.user_venue_engine_protections SET told_at = ${at} WHERE id = ${id} AND told_at IS NULL`;
  }
}
