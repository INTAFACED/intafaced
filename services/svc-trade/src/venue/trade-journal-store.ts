import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  journalTradeFiguresSchema,
  replayBarSchema,
  replayStopSchema,
  type JournalTradeFigures,
  type ReplayBar,
  type ReplayStop,
} from '@intafaced/contracts/trade-journal-procedures';

export interface JournalBook {
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
}

export interface StoredJournalTrade {
  readonly trade: JournalTradeFigures;
  readonly storedAt: Date;
}

export interface KeptReplay {
  readonly tradeId: string;
  readonly complete: boolean;
  readonly interval: string;
  readonly bars: readonly ReplayBar[];
  readonly stops: readonly ReplayStop[];
}

export interface StoredReplay extends KeptReplay {
  readonly storedAt: Date;
}

export function journalTradeComplete(trade: JournalTradeFigures): boolean {
  return trade.excursion.complete && trade.funding !== null;
}

// A reader can finish after another has seen more periods or the final settlement. Keep the same ordering in the SQL upsert.
function improves(was: JournalTradeFigures, trade: JournalTradeFigures): boolean {
  if (journalTradeComplete(was) && !journalTradeComplete(trade)) return false;
  if (was.settlementAdjustment !== undefined && trade.settlementAdjustment === undefined) return false;
  const before = was.funding === null ? -1 : (was.fundingPayments ?? 0);
  const after = trade.funding === null ? -1 : (trade.fundingPayments ?? 0);
  if (after < before) return false;
  return (
    (!journalTradeComplete(was) && journalTradeComplete(trade)) ||
    (trade.settlementAdjustment !== undefined && was.settlementAdjustment === undefined) ||
    after > before
  );
}

interface JournalBatch {
  readonly trades: readonly JournalTradeFigures[];
  readonly at: Date;
  readonly observed?: ReadonlySet<string>;
}

export interface TradeJournalStore {
  keep(book: JournalBook, batch: JournalBatch): Promise<void>;
  list(book: JournalBook, since: Date, limit: number): Promise<StoredJournalTrade[]>;
  keepReplays(book: JournalBook, replays: readonly KeptReplay[], at: Date): Promise<void>;
  replayOf(book: JournalBook, tradeId: string): Promise<StoredReplay | null>;
}

export const sameFills = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

function supersededBy(
  trades: readonly Pick<JournalTradeFigures, 'tradeId' | 'fillIds'>[],
  kept: readonly Pick<JournalTradeFigures, 'tradeId' | 'fillIds'>[],
  observed: ReadonlySet<string> | undefined,
): string[] {
  const paired = new Set(trades.flatMap((t) => t.fillIds));
  const closingFills = new Set(trades.map((t) => t.fillIds.at(-1)));
  return kept
    .filter((k) => {
      const same = trades.find((t) => t.tradeId === k.tradeId);
      if (same) return !sameFills(same.fillIds, k.fillIds);
      if (k.fillIds.every((id) => paired.has(id))) return true;
      const exit = k.fillIds.at(-1);
      return exit !== undefined && closingFills.has(exit) && observed !== undefined && k.fillIds.every((id) => observed.has(id));
    })
    .map((k) => k.tradeId);
}

const bookId = (b: JournalBook) => `${b.venueId}\n${b.owner}\n${b.subAccount ?? ''}`;

export class InMemoryTradeJournalStore implements TradeJournalStore {
  readonly rows = new Map<string, Map<string, StoredJournalTrade>>();
  async keep(book: JournalBook, batch: JournalBatch) {
    const { trades, at, observed } = batch;
    const rows = this.rows.get(bookId(book)) ?? new Map<string, StoredJournalTrade>();
    this.rows.set(bookId(book), rows);
    for (const id of supersededBy(
      trades,
      [...rows.values()].map((r) => r.trade),
      observed,
    )) {
      rows.delete(id);
      this.replays.get(bookId(book))?.delete(id);
    }
    for (const trade of trades) {
      const was = rows.get(trade.tradeId);
      if (!was || improves(was.trade, trade)) rows.set(trade.tradeId, { trade, storedAt: at });
    }
  }
  async list(book: JournalBook, since: Date, limit: number) {
    return [...(this.rows.get(bookId(book))?.values() ?? [])]
      .filter((r) => Date.parse(r.trade.closedAt) >= since.getTime())
      .sort((a, b) => Date.parse(b.trade.closedAt) - Date.parse(a.trade.closedAt))
      .slice(0, limit);
  }
  readonly replays = new Map<string, Map<string, StoredReplay>>();
  async keepReplays(book: JournalBook, replays: readonly KeptReplay[], at: Date) {
    const rows = this.replays.get(bookId(book)) ?? new Map<string, StoredReplay>();
    this.replays.set(bookId(book), rows);
    for (const r of replays) {
      const was = rows.get(r.tradeId);
      if (!was || (!was.complete && r.complete)) rows.set(r.tradeId, { ...r, storedAt: at });
    }
  }
  async replayOf(book: JournalBook, tradeId: string) {
    return this.replays.get(bookId(book))?.get(tradeId) ?? null;
  }
}

const Row = z.object({ trade: journalTradeFiguresSchema, stored_at: z.date() });
const ReplayRow = z.object({
  trade_id: z.string(),
  complete: z.boolean(),
  bar_interval: z.string(),
  bars: z.array(replayBarSchema),
  stops: z.array(replayStopSchema),
  stored_at: z.date(),
});

const inlineSchema1 = z.object({ trade: journalTradeFiguresSchema.pick({ tradeId: true, fillIds: true }) }).array();

const WRITE_CHUNK_SIZE = 500;

function dedupeById<T extends { readonly tradeId: string }>(items: readonly T[], better: (was: T, next: T) => boolean): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const was = byId.get(item.tradeId);
    if (!was || better(was, item)) byId.set(item.tradeId, item);
  }
  return [...byId.values()];
}

export class SqlTradeJournalStore implements TradeJournalStore {
  constructor(private readonly sql: Sql) {}

  async keep(book: JournalBook, batch: JournalBatch) {
    const { trades, at, observed } = batch;
    if (trades.length === 0) return;
    const rows = dedupeById(trades, improves);
    const subAccount = book.subAccount ?? '';
    const fills = [...new Set(rows.flatMap((t) => t.fillIds))];
    if (fills.length > 0) {
      const overlapping = inlineSchema1.parse(
        await this.sql`
          SELECT trade FROM trade.user_venue_journal_trades
          WHERE venue_id = ${book.venueId} AND owner = ${book.owner} AND sub_account = ${subAccount}
            AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(trade->'fillIds') f WHERE f = ANY(${fills}))`,
      );
      const gone = supersededBy(
        rows,
        overlapping.map((r) => r.trade),
        observed,
      );
      if (gone.length > 0)
        return this.sql.begin(async (tx) => {
          await tx`
            DELETE FROM trade.user_venue_journal_replays
            WHERE venue_id = ${book.venueId} AND owner = ${book.owner} AND sub_account = ${subAccount} AND trade_id = ANY(${gone})`;
          await tx`
            DELETE FROM trade.user_venue_journal_trades
            WHERE venue_id = ${book.venueId} AND owner = ${book.owner} AND sub_account = ${subAccount} AND trade_id = ANY(${gone})`;
          await this.write(tx, book, { trades: rows, at });
        });
    }
    if (rows.length <= WRITE_CHUNK_SIZE) {
      await this.write(this.sql, book, { trades: rows, at });
      return;
    }
    await this.sql.begin(async (tx) => {
      await this.write(tx, book, { trades: rows, at });
    });
  }

  private async write(sql: Sql | TransactionSql, book: JournalBook, { trades, at }: JournalBatch) {
    if (trades.length === 0) return;
    const subAccount = book.subAccount ?? '';
    for (let i = 0; i < trades.length; i += WRITE_CHUNK_SIZE) {
      const chunk = trades.slice(i, i + WRITE_CHUNK_SIZE);
      await sql`
        INSERT INTO trade.user_venue_journal_trades AS saved
          (venue_id, owner, sub_account, trade_id, symbol, closed_at, complete, trade, stored_at)
        SELECT
          ${book.venueId}::text, ${book.owner}::text, ${subAccount}::text,
          r.trade_id, r.symbol, r.closed_at, r.complete, r.trade::jsonb, ${at}
        FROM unnest(
          ${chunk.map((t) => t.tradeId)}::text[],
          ${chunk.map((t) => t.symbol)}::text[],
          ${chunk.map((t) => new Date(t.closedAt))}::timestamptz[],
          ${chunk.map((t) => journalTradeComplete(t))}::boolean[],
          ${chunk.map((t) => JSON.stringify(t))}::text[]
        ) AS r(trade_id, symbol, closed_at, complete, trade)
        ON CONFLICT (venue_id, owner, sub_account, trade_id) DO UPDATE SET
          complete = EXCLUDED.complete, trade = EXCLUDED.trade, stored_at = EXCLUDED.stored_at
        WHERE (NOT saved.complete OR EXCLUDED.complete)
          AND (saved.trade->>'settlementAdjustment' IS NULL OR EXCLUDED.trade->>'settlementAdjustment' IS NOT NULL)
          AND (saved.trade->>'funding' IS NULL OR (EXCLUDED.trade->>'funding' IS NOT NULL
               AND COALESCE((EXCLUDED.trade->>'fundingPayments')::int, 0) >= COALESCE((saved.trade->>'fundingPayments')::int, 0)))
          AND ((NOT saved.complete AND EXCLUDED.complete)
            OR (saved.trade->>'settlementAdjustment' IS NULL AND EXCLUDED.trade->>'settlementAdjustment' IS NOT NULL)
            OR (EXCLUDED.trade->>'funding' IS NOT NULL AND (saved.trade->>'funding' IS NULL
               OR COALESCE((EXCLUDED.trade->>'fundingPayments')::int, 0) > COALESCE((saved.trade->>'fundingPayments')::int, 0))))`;
    }
  }

  async list(book: JournalBook, since: Date, limit: number) {
    const rows = Row.array().parse(
      await this.sql`
      SELECT trade, stored_at FROM trade.user_venue_journal_trades
      WHERE venue_id = ${book.venueId} AND owner = ${book.owner} AND sub_account = ${book.subAccount ?? ''} AND closed_at >= ${since}
      ORDER BY closed_at DESC, trade_id DESC
      LIMIT ${limit}`,
    );
    return rows.map((r) => ({ trade: r.trade, storedAt: r.stored_at }));
  }

  async keepReplays(book: JournalBook, replays: readonly KeptReplay[], at: Date) {
    if (replays.length === 0) return;
    const rows = dedupeById(replays, (was, next) => !was.complete && next.complete);
    if (rows.length <= WRITE_CHUNK_SIZE) {
      await this.writeReplays(this.sql, book, { replays: rows, at });
      return;
    }
    await this.sql.begin(async (tx) => {
      await this.writeReplays(tx, book, { replays: rows, at });
    });
  }

  private async writeReplays(
    sql: Sql | TransactionSql,
    book: JournalBook,
    { replays, at }: { readonly replays: readonly KeptReplay[]; readonly at: Date },
  ) {
    if (replays.length === 0) return;
    const subAccount = book.subAccount ?? '';
    for (let i = 0; i < replays.length; i += WRITE_CHUNK_SIZE) {
      const chunk = replays.slice(i, i + WRITE_CHUNK_SIZE);
      await sql`
        INSERT INTO trade.user_venue_journal_replays
          (venue_id, owner, sub_account, trade_id, complete, bar_interval, bars, stops, stored_at)
        SELECT
          ${book.venueId}::text, ${book.owner}::text, ${subAccount}::text,
          r.trade_id, r.complete, r.bar_interval, r.bars::jsonb, r.stops::jsonb, ${at}
        FROM unnest(
          ${chunk.map((r) => r.tradeId)}::text[],
          ${chunk.map((r) => r.complete)}::boolean[],
          ${chunk.map((r) => r.interval)}::text[],
          ${chunk.map((r) => JSON.stringify(r.bars))}::text[],
          ${chunk.map((r) => JSON.stringify(r.stops))}::text[]
        ) AS r(trade_id, complete, bar_interval, bars, stops)
        ON CONFLICT (venue_id, owner, sub_account, trade_id) DO UPDATE SET
          complete = EXCLUDED.complete, bar_interval = EXCLUDED.bar_interval, bars = EXCLUDED.bars, stops = EXCLUDED.stops,
          stored_at = EXCLUDED.stored_at
        WHERE NOT trade.user_venue_journal_replays.complete AND EXCLUDED.complete`;
    }
  }

  async replayOf(book: JournalBook, tradeId: string) {
    const [row] = ReplayRow.array().parse(
      await this.sql`
      SELECT trade_id, complete, bar_interval, bars, stops, stored_at FROM trade.user_venue_journal_replays
      WHERE venue_id = ${book.venueId} AND owner = ${book.owner} AND sub_account = ${book.subAccount ?? ''} AND trade_id = ${tradeId}`,
    );
    return row
      ? {
          tradeId: row.trade_id,
          complete: row.complete,
          interval: row.bar_interval,
          bars: row.bars,
          stops: row.stops,
          storedAt: row.stored_at,
        }
      : null;
  }
}
