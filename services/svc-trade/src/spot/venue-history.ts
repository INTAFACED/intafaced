import type { Sql } from 'postgres';
import { z } from 'zod';
import {
  HISTORY_SCHEMA_VERSION,
  HISTORY_VENUE_PROVENANCE,
  type HistoryDatasetKind,
  type HistoryDatasetManifest,
  type HistoryGap,
} from '@intafaced/contracts/trade-history';
import { formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';
import {
  utcDayBounds,
  type HistoryBookSnapshotRow,
  type HistoryCandleRow,
  type HistoryTradeRow,
  type SqlHistoryDatasets,
} from './history-datasets.js';

export interface VenueTapePrint {
  readonly tradeId: string;
  readonly price: Amount;
  readonly amount: Amount;
  readonly takerSide: 'buy' | 'sell' | null;
  readonly tradedAt: Date;
}

export interface VenueTapeLevel {
  readonly price: Amount;
  readonly amount: Amount;
}

export interface VenueMarket {
  readonly venueId: string;
  readonly symbol: string;
}

export function venueDatasetKeyFor(market: VenueMarket, kind: HistoryDatasetKind, day: string): string {
  return `history:venue:${market.venueId}:${market.symbol}:${kind}:${day}`;
}

export function utcDayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function readCompleteness(reads: number, unbroken: number): string {
  if (!Number.isSafeInteger(reads) || !Number.isSafeInteger(unbroken) || unbroken < 0 || unbroken > reads) {
    throw new RangeError(`reads ${reads} and unbroken ${unbroken} are not a count and a part of it`);
  }
  if (reads === 0) return '100.00';
  const scaled = (BigInt(unbroken) * 10_000n + BigInt(reads) / 2n) / BigInt(reads);
  return `${scaled / 100n}.${(scaled % 100n).toString().padStart(2, '0')}`;
}

export function newPrintsOf(
  read: readonly VenueTapePrint[],
  kept: ReadonlySet<string>,
  hadAny: boolean,
): { readonly fresh: VenueTapePrint[]; readonly broken: boolean } {
  const seen = new Set<string>();
  const fresh: VenueTapePrint[] = [];
  let overlapped = false;
  for (const p of read) {
    if (kept.has(p.tradeId)) {
      overlapped = true;
      continue;
    }
    if (seen.has(p.tradeId)) continue;
    seen.add(p.tradeId);
    fresh.push(p);
  }
  const order = new Map(read.map((p, i) => [p.tradeId, i]));
  fresh.sort((a, b) => a.tradedAt.getTime() - b.tradedAt.getTime() || (order.get(b.tradeId) ?? 0) - (order.get(a.tradeId) ?? 0));
  return { fresh, broken: fresh.length > 0 && hadAny && !overlapped };
}

const pgBigint = z.union([z.string(), z.number()]).transform((v) => Number(v));
const printRowSchema = z.object({
  sequence: pgBigint,
  trade_id: z.string(),
  price: z.string(),
  qty: z.string(),
  taker_side: z.enum(['buy', 'sell']).nullable(),
  traded_at: z.coerce.date(),
});
const levelsSchema = z.array(z.tuple([z.string(), z.string()]));
const jsonColumn = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((val) => (typeof val === 'string' ? JSON.parse(val) : val), schema);
const bookRowSchema = z.object({
  sequence: pgBigint,
  captured_at: z.coerce.date(),
  bids: jsonColumn(levelsSchema),
  asks: jsonColumn(levelsSchema),
});
const readsRowSchema = z.object({ reads: z.coerce.number().int(), unbroken: z.coerce.number().int() });
const gapRowSchema = z.object({ after_sequence: pgBigint, before_sequence: pgBigint });
const dayRowSchema = z.object({ day: z.string() });
const stalePrintDayRowSchema = z.object({ day: z.string(), need_trades: z.boolean(), need_candles: z.boolean() });

function span(seqs: readonly number[]): { firstSequence: number | null; lastSequence: number | null } {
  let firstSequence: number | null = null;
  let lastSequence: number | null = null;
  for (const s of seqs) {
    if (firstSequence === null || s < firstSequence) firstSequence = s;
    if (lastSequence === null || s > lastSequence) lastSequence = s;
  }
  return { firstSequence, lastSequence };
}

const levels = (side: readonly VenueTapeLevel[]): [string, string][] => side.map((l) => [formatAmount(l.price), formatAmount(l.amount)]);

const inlineSchema1 = z.object({ trade_id: z.string() }).array();
const inlineSchema2 = z.object({ sequence: pgBigint }).array();
const inlineSchema3 = z.object({ sequence: pgBigint }).array();

const MAX_SEEN_PRINTS_PER_MARKET = 2_000;

export class SqlVenueHistory {
  private readonly seenPrints = new Map<string, Set<string>>();

  constructor(
    private readonly sql: Sql,
    private readonly files: SqlHistoryDatasets,
  ) {}

  private rememberPrints(key: string, ids: readonly string[]): void {
    let seen = this.seenPrints.get(key);
    if (!seen) {
      seen = new Set();
      this.seenPrints.set(key, seen);
    }
    for (const id of ids) seen.add(id);
    if (seen.size > MAX_SEEN_PRINTS_PER_MARKET) {
      const drop = seen.size - MAX_SEEN_PRINTS_PER_MARKET;
      let i = 0;
      for (const old of seen) {
        seen.delete(old);
        if (++i >= drop) break;
      }
    }
  }

  async recordPrints(
    market: VenueMarket,
    read: { readonly prints: readonly VenueTapePrint[]; readonly at: Date },
  ): Promise<{ readonly kept: number; readonly broken: boolean }> {
    const { venueId, symbol } = market;
    const readAt = read.at;
    if (read.prints.length === 0) return { kept: 0, broken: false };
    const cacheKey = `${venueId}\u0000${symbol}`;
    const cached = this.seenPrints.get(cacheKey);
    if (cached && read.prints.every((p) => cached.has(p.tradeId))) return { kept: 0, broken: false };
    const result = await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`trade.history_venue_prints:${venueId}:${symbol}`}))`;
      const ids = [...new Set(read.prints.map((p) => p.tradeId))];
      const kept = new Set(
        inlineSchema1
          .parse(
            await tx`
              SELECT trade_id FROM trade.history_venue_prints
               WHERE venue_id = ${venueId} AND symbol = ${symbol} AND trade_id = ANY(${ids})
            `,
          )
          .map((r) => r.trade_id),
      );
      const [last] = inlineSchema2.parse(
        await tx`
            SELECT sequence FROM trade.history_venue_prints
             WHERE venue_id = ${venueId} AND symbol = ${symbol}
             ORDER BY sequence DESC
             LIMIT 1
          `,
      );
      const { fresh, broken } = newPrintsOf(read.prints, kept, last !== undefined);
      if (fresh.length === 0) return { kept: 0, broken: false };
      let first: number | null = null;
      for (const p of fresh) {
        const [row] = inlineSchema3.parse(
          await tx`
              INSERT INTO trade.history_venue_prints (venue_id, symbol, trade_id, price, qty, taker_side, traded_at, read_at)
              VALUES (${venueId}, ${symbol}, ${p.tradeId}, ${formatAmount(p.price)}::numeric, ${formatAmount(p.amount)}::numeric,
                      ${p.takerSide}, ${p.tradedAt}, ${readAt})
              RETURNING sequence
            `,
        );
        if (first === null && row) first = row.sequence;
      }
      const day = utcDayOf(readAt);
      await tx`
        INSERT INTO trade.history_venue_reads (venue_id, symbol, day, reads, unbroken)
        VALUES (${venueId}, ${symbol}, ${day}, 1, ${broken ? 0 : 1})
        ON CONFLICT (venue_id, symbol, day) DO UPDATE SET
          reads = trade.history_venue_reads.reads + 1,
          unbroken = trade.history_venue_reads.unbroken + EXCLUDED.unbroken
      `;
      if (broken && last && first !== null) {
        await tx`
          INSERT INTO trade.history_venue_gaps (venue_id, symbol, after_sequence, before_sequence, found_at)
          VALUES (${venueId}, ${symbol}, ${last.sequence}, ${first}, ${readAt})
          ON CONFLICT DO NOTHING
        `;
      }
      return { kept: fresh.length, broken };
    });
    this.rememberPrints(
      cacheKey,
      read.prints.map((p) => p.tradeId),
    );
    return result;
  }

  async captureBook(
    market: VenueMarket,
    book: { readonly bids: readonly VenueTapeLevel[]; readonly asks: readonly VenueTapeLevel[]; readonly at: Date },
  ): Promise<boolean> {
    const { venueId, symbol } = market;
    const capturedAt = book.at;
    if (book.bids.length === 0 && book.asks.length === 0) return false;
    await this.sql`
      INSERT INTO trade.history_venue_book_snapshots (venue_id, symbol, captured_at, bids, asks)
      VALUES (${venueId}, ${symbol}, ${capturedAt}, ${JSON.stringify(levels(book.bids))}::text::jsonb,
              ${JSON.stringify(levels(book.asks))}::text::jsonb)
    `;
    return true;
  }

  async daysToBuild(
    { venueId, symbol }: VenueMarket,
    opts: { readonly includeBooks?: boolean } = {},
  ): Promise<{ tradeDays: string[]; candleDays: string[]; bookDays: string[] }> {
    const tradesPrefix = `history:venue:${venueId}:${symbol}:trades:`;
    const candlesPrefix = `history:venue:${venueId}:${symbol}:candles:`;
    const booksPrefix = `history:venue:${venueId}:${symbol}:book_snapshots:`;
    const [prints, books] = await Promise.all([
      this.sql`
        WITH days AS (
          SELECT to_char(traded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                 MAX(sequence) AS max_seq
            FROM trade.history_venue_prints
           WHERE venue_id = ${venueId} AND symbol = ${symbol}
           GROUP BY 1
           ORDER BY 1 DESC
           LIMIT 31
        )
        SELECT d.day,
               (dt.dataset_key IS NULL OR (dt.window_end <= now() AND dt.last_sequence IS DISTINCT FROM d.max_seq)) AS need_trades,
               (dc.dataset_key IS NULL OR (dc.window_end <= now() AND dc.last_sequence IS DISTINCT FROM d.max_seq)) AS need_candles
          FROM days d
          LEFT JOIN trade.history_datasets dt ON dt.dataset_key = ${tradesPrefix} || d.day
          LEFT JOIN trade.history_datasets dc ON dc.dataset_key = ${candlesPrefix} || d.day
         WHERE dt.dataset_key IS NULL
            OR dc.dataset_key IS NULL
            OR (dt.window_end <= now() AND dt.last_sequence IS DISTINCT FROM d.max_seq)
            OR (dc.window_end <= now() AND dc.last_sequence IS DISTINCT FROM d.max_seq)
         ORDER BY d.day DESC
      `,
      opts.includeBooks === false
        ? Promise.resolve([])
        : this.sql`
            WITH days AS (
              SELECT to_char(captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                     MAX(sequence) AS max_seq
                FROM trade.history_venue_book_snapshots
               WHERE venue_id = ${venueId} AND symbol = ${symbol}
               GROUP BY 1
               ORDER BY 1 DESC
               LIMIT 31
            )
            SELECT d.day
              FROM days d
              LEFT JOIN trade.history_datasets db ON db.dataset_key = ${booksPrefix} || d.day
             WHERE db.dataset_key IS NULL
                OR (db.window_end <= now() AND db.last_sequence IS DISTINCT FROM d.max_seq)
             ORDER BY d.day DESC
          `,
    ]);
    const printRows = stalePrintDayRowSchema.array().parse(prints);
    return {
      tradeDays: printRows.filter((r) => r.need_trades).map((r) => r.day),
      candleDays: printRows.filter((r) => r.need_candles).map((r) => r.day),
      bookDays: dayRowSchema
        .array()
        .parse(books)
        .map((r) => r.day),
    };
  }

  async activeDays({ venueId, symbol }: VenueMarket): Promise<{ tradeDays: string[]; bookDays: string[] }> {
    const [trades, books] = await Promise.all([
      this.sql`
        SELECT DISTINCT to_char(traded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day
          FROM trade.history_venue_prints
         WHERE venue_id = ${venueId} AND symbol = ${symbol}
         ORDER BY day DESC
         LIMIT 31
      `,
      this.sql`
        SELECT DISTINCT to_char(captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day
          FROM trade.history_venue_book_snapshots
         WHERE venue_id = ${venueId} AND symbol = ${symbol}
         ORDER BY day DESC
         LIMIT 31
      `,
    ]);
    return {
      tradeDays: dayRowSchema
        .array()
        .parse(trades)
        .map((r) => r.day),
      bookDays: dayRowSchema
        .array()
        .parse(books)
        .map((r) => r.day),
    };
  }

  private async printsIn({ venueId, symbol }: VenueMarket, { windowStart, windowEnd }: { windowStart: Date; windowEnd: Date }) {
    return printRowSchema.array().parse(
      await this.sql`
        SELECT sequence, trade_id, price::text AS price, qty::text AS qty, taker_side, traded_at
          FROM trade.history_venue_prints
         WHERE venue_id = ${venueId} AND symbol = ${symbol}
           AND traded_at >= ${windowStart} AND traded_at < ${windowEnd}
         ORDER BY traded_at ASC, sequence ASC
      `,
    );
  }

  private async readStats({ venueId, symbol }: VenueMarket, day: string) {
    const { windowStart, windowEnd } = utcDayBounds(day);
    const [reads] = readsRowSchema.array().parse(
      await this.sql`
        SELECT reads, unbroken FROM trade.history_venue_reads
         WHERE venue_id = ${venueId} AND symbol = ${symbol} AND day = ${day}
      `,
    );
    const gaps: HistoryGap[] = gapRowSchema
      .array()
      .parse(
        await this.sql`
          SELECT g.after_sequence, g.before_sequence
            FROM trade.history_venue_gaps g
            INNER JOIN trade.history_venue_prints p
              ON p.venue_id = g.venue_id AND p.symbol = g.symbol AND p.sequence = g.before_sequence
           WHERE g.venue_id = ${venueId} AND g.symbol = ${symbol}
             AND p.traded_at >= ${windowStart} AND p.traded_at < ${windowEnd}
           ORDER BY g.before_sequence ASC
        `,
      )
      .map((g) => ({ fromSequence: g.after_sequence, toSequence: g.before_sequence }));
    return { completenessPct: readCompleteness(reads?.reads ?? 0, reads?.unbroken ?? 0), gaps };
  }

  private write(file: {
    readonly market: VenueMarket;
    readonly kind: HistoryDatasetKind;
    readonly day: string;
    readonly rows: readonly Record<string, unknown>[];
    readonly stats: { firstSequence: number | null; lastSequence: number | null; completenessPct: string; gaps: HistoryGap[] };
  }): Promise<HistoryDatasetManifest> {
    const { market, kind, day, rows, stats } = file;
    const { venueId, symbol } = market;
    const { windowStart, windowEnd } = utcDayBounds(day);
    return this.files.upsertDataset({
      key: venueDatasetKeyFor(market, kind, day),
      marketId: null,
      venueId,
      provenance: HISTORY_VENUE_PROVENANCE,
      symbol,
      kind,
      day,
      windowStart,
      windowEnd,
      rows,
      stats,
    });
  }

  async buildTrades(market: VenueMarket, day: string): Promise<HistoryDatasetManifest | null> {
    const { symbol } = market;
    const { windowStart, windowEnd } = utcDayBounds(day);
    const prints = await this.printsIn(market, { windowStart, windowEnd });
    if (prints.length === 0) return null;
    const rows: HistoryTradeRow[] = prints.map((p) => {
      const price = parseAmount(p.price);
      const qty = parseAmount(p.qty);
      return {
        schemaVersion: HISTORY_SCHEMA_VERSION,
        symbol,
        id: p.trade_id,
        sequence: p.sequence,
        side: p.taker_side,
        price: formatAmount(price),
        qty: formatAmount(qty),
        quoteAmount: formatAmount(mul(price, qty, 'floor')),
        ts: p.traded_at.toISOString(),
      };
    });
    const read = await this.readStats(market, day);
    return this.write({ market, kind: 'trades', day, rows, stats: { ...span(prints.map((p) => p.sequence)), ...read } });
  }

  async buildCandles(market: VenueMarket, day: string): Promise<HistoryDatasetManifest | null> {
    const { symbol } = market;
    const { windowStart, windowEnd } = utcDayBounds(day);
    const prints = await this.printsIn(market, { windowStart, windowEnd });
    if (prints.length === 0) return null;
    const minute = 60_000;
    const buckets = new Map<number, { open: Amount; high: Amount; low: Amount; close: Amount; volume: Amount }>();
    for (const p of prints) {
      const at = Math.floor(p.traded_at.getTime() / minute) * minute;
      const price = parseAmount(p.price);
      const qty = parseAmount(p.qty);
      const b = buckets.get(at);
      if (!b) buckets.set(at, { open: price, high: price, low: price, close: price, volume: qty });
      else {
        if (price > b.high) b.high = price;
        if (price < b.low) b.low = price;
        b.close = price;
        b.volume += qty;
      }
    }
    const rows: HistoryCandleRow[] = [...buckets.entries()]
      .sort(([a], [b]) => a - b)
      .map(([openTimeMs, b]) => ({
        schemaVersion: HISTORY_SCHEMA_VERSION,
        symbol,
        timeframe: '1m',
        openTimeMs,
        openTime: new Date(openTimeMs).toISOString(),
        open: formatAmount(b.open),
        high: formatAmount(b.high),
        low: formatAmount(b.low),
        close: formatAmount(b.close),
        volume: formatAmount(b.volume),
      }));
    const read = await this.readStats(market, day);
    return this.write({ market, kind: 'candles', day, rows, stats: { ...span(prints.map((p) => p.sequence)), ...read } });
  }

  async buildBook(market: VenueMarket, day: string): Promise<HistoryDatasetManifest | null> {
    const { venueId, symbol } = market;
    const { windowStart, windowEnd } = utcDayBounds(day);
    const snaps = bookRowSchema.array().parse(
      await this.sql`
        SELECT sequence, captured_at, bids, asks
          FROM trade.history_venue_book_snapshots
         WHERE venue_id = ${venueId} AND symbol = ${symbol}
           AND captured_at >= ${windowStart} AND captured_at < ${windowEnd}
         ORDER BY captured_at ASC, sequence ASC
      `,
    );
    if (snaps.length === 0) return null;
    const rows: HistoryBookSnapshotRow[] = snaps.map((s) => ({
      schemaVersion: HISTORY_SCHEMA_VERSION,
      symbol,
      sequence: s.sequence,
      capturedAt: s.captured_at.toISOString(),
      bids: s.bids,
      asks: s.asks,
    }));
    return this.write({
      market,
      kind: 'book_snapshots',
      day,
      rows,
      stats: {
        ...span(snaps.map((s) => s.sequence)),
        completenessPct: '100.00',
        gaps: [],
      },
    });
  }
}
