import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';

/** A resting entry's stop or target (entry-exits.ts), held in `trade.user_venue_entry_exits`. No balance, no post. */
export interface EntryExit {
  readonly id: string;
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly clientKey: string;
  readonly entryKey: string;
  readonly symbol: string;
  readonly kind: 'take_profit' | 'stop_loss';
  readonly side: 'buy' | 'sell';
  readonly triggerPrice: Amount;
  readonly triggerSource: 'mark' | 'last';
  readonly region: string;
  readonly status: 'waiting' | 'set' | 'failed' | 'cancelled';
  readonly unprotected: Amount;
  readonly failure: string | null;
  readonly createdAt: Date;
}

export type EntryExitEnd =
  { readonly status: 'set' | 'cancelled'; readonly failure?: undefined } | { readonly status: 'failed'; readonly failure: string };

export interface EntryExitStore {
  /** Inserts the exit, or returns the one already stored under its `(userId, clientKey)`. */
  createOnce(e: EntryExit): Promise<EntryExit>;
  /** Every exit still waiting, oldest first (the engine's work). */
  waiting(): Promise<readonly EntryExit[]>;
  /** One account's exits still waiting, and those that failed since `failedSince`. */
  listForOwner(scope: { userId: string; venueId: string; owner: string }, failedSince: Date): Promise<readonly EntryExit[]>;
  /** What the entry has filled with no exit yet, while the exit waits. */
  setUnprotected(id: string, amount: Amount, at: Date): Promise<void>;
  /** Ends a waiting exit; an ended one never changes. */
  end(id: string, at: Date, to: EntryExitEnd): Promise<void>;
}

export class InMemoryEntryExitStore implements EntryExitStore {
  readonly rows = new Map<string, EntryExit>();
  async createOnce(e: EntryExit) {
    for (const r of this.rows.values()) if (r.userId === e.userId && r.clientKey === e.clientKey) return r;
    this.rows.set(e.id, e);
    return e;
  }
  async waiting() {
    return [...this.rows.values()].filter((r) => r.status === 'waiting');
  }
  async listForOwner(scope: { userId: string; venueId: string; owner: string }, failedSince: Date) {
    return [...this.rows.values()].filter(
      (r) =>
        r.userId === scope.userId &&
        r.venueId === scope.venueId &&
        r.owner === scope.owner &&
        (r.status === 'waiting' || (r.status === 'failed' && r.createdAt >= failedSince)),
    );
  }
  async setUnprotected(id: string, amount: Amount) {
    const r = this.rows.get(id);
    if (r?.status === 'waiting') this.rows.set(id, { ...r, unprotected: amount });
  }
  async end(id: string, _at: Date, { status, failure }: EntryExitEnd) {
    const r = this.rows.get(id);
    if (r?.status === 'waiting')
      this.rows.set(id, { ...r, status, failure: failure ?? null, unprotected: status === 'failed' ? r.unprotected : ZERO });
  }
}

const when = z.union([z.date(), z.string()]).transform((v) => (v instanceof Date ? v : new Date(v)));
const amount = z.string().transform((v) => parseAmount(v));
const EntryExitRow = z
  .object({
    id: z.string(),
    user_id: z.string(),
    venue_id: z.string(),
    owner: z.string(),
    client_key: z.string(),
    entry_key: z.string(),
    symbol: z.string(),
    kind: z.enum(['take_profit', 'stop_loss']),
    side: z.enum(['buy', 'sell']),
    trigger_price: amount,
    trigger_source: z.enum(['mark', 'last']),
    region: z.string(),
    status: z.enum(['waiting', 'set', 'failed', 'cancelled']),
    unprotected: amount,
    failure: z.string().nullable(),
    created_at: when,
  })
  .transform((r): EntryExit => ({
    id: r.id,
    userId: r.user_id,
    venueId: r.venue_id,
    owner: r.owner,
    clientKey: r.client_key,
    entryKey: r.entry_key,
    symbol: r.symbol,
    kind: r.kind,
    side: r.side,
    triggerPrice: r.trigger_price,
    triggerSource: r.trigger_source,
    region: r.region,
    status: r.status,
    unprotected: r.unprotected,
    failure: r.failure,
    createdAt: r.created_at,
  }));
const Rows = EntryExitRow.array();

export class SqlEntryExitStore implements EntryExitStore {
  constructor(private readonly sql: Sql) {}

  async createOnce(e: EntryExit) {
    await this.sql`
      INSERT INTO trade.user_venue_entry_exits
        (id, user_id, venue_id, owner, client_key, entry_key, symbol, kind, side, trigger_price, trigger_source, region,
         status, created_at, updated_at)
      VALUES (${e.id}, ${e.userId}, ${e.venueId}, ${e.owner}, ${e.clientKey}, ${e.entryKey}, ${e.symbol}, ${e.kind}, ${e.side},
        ${formatAmount(e.triggerPrice)}, ${e.triggerSource}, ${e.region}, ${e.status}, ${e.createdAt}, ${e.createdAt})
      ON CONFLICT (user_id, client_key) DO NOTHING`;
    const [stored] = Rows.parse(
      await this.sql`SELECT * FROM trade.user_venue_entry_exits WHERE user_id = ${e.userId} AND client_key = ${e.clientKey}`,
    );
    return stored ?? e;
  }

  async waiting() {
    return Rows.parse(await this.sql`SELECT * FROM trade.user_venue_entry_exits WHERE status = 'waiting' ORDER BY created_at, id`);
  }

  async listForOwner(scope: { userId: string; venueId: string; owner: string }, failedSince: Date) {
    return Rows.parse(
      await this.sql`
        SELECT * FROM trade.user_venue_entry_exits
        WHERE user_id = ${scope.userId} AND venue_id = ${scope.venueId} AND owner = ${scope.owner}
          AND (status = 'waiting' OR (status = 'failed' AND created_at >= ${failedSince}))
        ORDER BY created_at, id`,
    );
  }

  async setUnprotected(id: string, value: Amount, at: Date) {
    await this.sql`
      UPDATE trade.user_venue_entry_exits SET unprotected = ${formatAmount(value)}, updated_at = ${at}
      WHERE id = ${id} AND status = 'waiting'`;
  }

  async end(id: string, at: Date, { status, failure }: EntryExitEnd) {
    await this.sql`
      UPDATE trade.user_venue_entry_exits
      SET status = ${status}, failure = ${failure ?? null}, updated_at = ${at},
          unprotected = CASE WHEN ${status} = 'failed' THEN unprotected ELSE 0 END
      WHERE id = ${id} AND status = 'waiting'`;
  }
}
