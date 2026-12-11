/**
 * Historical market data files on the launch desk (RC-cex-spot-05; J-cex-spot-15 #10): with our own book off, a file is
 * the outside venue's public prints and book on a market we list, as svc-trade read them. Nothing here is our own record
 * of a trade: the venue is the record, and these tables keep what its public reads said, once.
 *
 * - Prints: each read keeps the prints not kept yet, numbered in the order first read (`sequence`). A read that returned
 *   only prints not kept yet, after earlier ones were, may have missed some between them: that is a gap, named in the
 *   manifest between the two kept prints either side. A file's completeness is the share of the day's reads that kept a
 *   new print and also returned one already kept.
 * - Book: the venue's public book, captured at the owner's book interval (`TRADE_HISTORY_BOOK_INTERVAL_MS`); an empty
 *   book is not captured.
 *
 * The files share the manifests, the encoding and the download door with our own book's (`history-datasets.ts`).
 * Public market data only: no account identifier and no order id ever appear in a row.
 */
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

/** One public print as the venue published it. */
export interface VenueTapePrint {
  readonly tradeId: string;
  readonly price: Amount;
  readonly amount: Amount;
  readonly takerSide: 'buy' | 'sell' | null;
  readonly tradedAt: Date;
}

/** One level of the venue's public book. */
export interface VenueTapeLevel {
  readonly price: Amount;
  readonly amount: Amount;
}

/** One market on one outside venue. */
export interface VenueMarket {
  readonly venueId: string;
  readonly symbol: string;
}

/** Business key of a venue market's file for one UTC day. */
export function venueDatasetKeyFor(market: VenueMarket, kind: HistoryDatasetKind, day: string): string {
  return `history:venue:${market.venueId}:${market.symbol}:${kind}:${day}`;
}

/** The UTC day `at` falls in, as `YYYY-MM-DD`. */
export function utcDayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * Completeness of a day's prints from its reads: the share of reads that kept a new print and also returned a print
 * already kept, to two decimals. No such read: nothing was read that day, so nothing could be missed by a read.
 */
export function readCompleteness(reads: number, unbroken: number): string {
  if (!Number.isSafeInteger(reads) || !Number.isSafeInteger(unbroken) || unbroken < 0 || unbroken > reads) {
    throw new RangeError(`reads ${reads} and unbroken ${unbroken} are not a count and a part of it`);
  }
  if (reads === 0) return '100.00';
  const scaled = (BigInt(unbroken) * 10_000n + BigInt(reads) / 2n) / BigInt(reads);
  return `${scaled / 100n}.${(scaled % 100n).toString().padStart(2, '0')}`;
}

/** The prints of one read to keep, oldest first, and whether the read could have missed some (a gap). */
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
  // Oldest first, so the reading order follows the venue's time; a tie keeps the venue's own order (newest first read).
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

/** The lowest and highest of a list of sequences, without spreading a day's worth into one call. */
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

/** The venue's public tape and book as svc-trade kept them, and the files built from them. */
export class SqlVenueHistory {
  constructor(
    private readonly sql: Sql,
    private readonly files: SqlHistoryDatasets,
  ) {}

  /**
   * Keep one read of a market's prints. Under one lock per market, so two readers number prints in one order and
   * count each read once. Returns how many prints it kept and whether the read could have missed some.
   */
  async recordPrints(
    market: VenueMarket,
    read: { readonly prints: readonly VenueTapePrint[]; readonly at: Date },
  ): Promise<{ readonly kept: number; readonly broken: boolean }> {
    const { venueId, symbol } = market;
    const readAt = read.at;
    if (read.prints.length === 0) return { kept: 0, broken: false };
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`trade.history_venue_prints:${venueId}:${symbol}`}))`;
      const ids = [...new Set(read.prints.map((p) => p.tradeId))];
      const kept = new Set(
        z
          .object({ trade_id: z.string() })
          .array()
          .parse(
            await tx`
              SELECT trade_id FROM trade.history_venue_prints
               WHERE venue_id = ${venueId} AND symbol = ${symbol} AND trade_id = ANY(${ids})
            `,
          )
          .map((r) => r.trade_id),
      );
      const [last] = z
        .object({ sequence: pgBigint })
        .array()
        .parse(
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
        const [row] = z
          .object({ sequence: pgBigint })
          .array()
          .parse(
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
  }

  /** Keep one capture of the venue's public book. An empty book is not kept. Returns whether it was kept. */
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

  /**
   * The UTC days (newest first, at most 31) whose dataset file actually needs building: either no file exists yet, or
   * the day's window has closed (`window_end <= now()`) and its source table holds a newer sequence than the published
   * manifest. Open windows already published keep their first file (`upsertDataset` discards updates while open), and
   * closed days whose `last_sequence` already matches `MAX(sequence)` are already complete.
   */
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

  /** The UTC days (newest first, at most 31) with kept prints, and with kept book captures. */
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

  /** The day's read count, and the gaps whose later print traded in the window. */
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

  /** The `trades` file of a venue market's UTC day: every kept print, oldest first. Null when the day has none. */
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

  /** The 1m `candles` file of a venue market's UTC day from its kept prints; a minute with none is absent. */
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

  /**
   * The `book_snapshots` file of a venue market's UTC day: every kept capture, oldest first. Its completeness is of the
   * captures kept, as our own book's is: a capture is a checkpoint, not one row per numbered event.
   */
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
