import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Sql } from 'postgres';
import { z } from 'zod';
import {
  HISTORY_PROVENANCE,
  HISTORY_SCHEMA_VERSION,
  HISTORY_VENUE_PROVENANCE,
  TRADE_HISTORY_DATASET_NOT_FOUND,
  historyGapSchema,
  historyKindSchema,
  type HistoryCorrection,
  type HistoryDatasetKind,
  type HistoryDatasetManifest,
  type HistoryGap,
  type HistorySchemasResponse,
  type HistorySource,
} from '@intafaced/contracts/trade-history';
import type { OrderSide } from './types.js';
import { TradeError } from './types.js';

export function utcDayBounds(day: string): { windowStart: Date; windowEnd: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new RangeError(`invalid history day ${day}: expected YYYY-MM-DD`);
  }
  const windowStart = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(windowStart.getTime()) || windowStart.toISOString().slice(0, 10) !== day) {
    throw new RangeError(`invalid history day ${day}: not a calendar date`);
  }
  const windowEnd = new Date(windowStart.getTime() + 86_400_000);
  return { windowStart, windowEnd };
}

export function encodeDeterministicNdjsonGzip(rows: readonly Record<string, unknown>[]): {
  readonly payloadGzip: Buffer;
  readonly byteLength: number;
  readonly sha256: string;
} {
  const ndjson = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length > 0 ? '\n' : '');
  const gzipped = Buffer.from(gzipSync(Buffer.from(ndjson, 'utf8'), { level: 9 }));
  // External: RFC 1952 header: bytes 4..7 = MTIME (0 = none), byte 9 = OS (3 = Unix).
  gzipped[4] = 0;
  gzipped[5] = 0;
  gzipped[6] = 0;
  gzipped[7] = 0;
  gzipped[9] = 3;
  const sha256 = createHash('sha256').update(gzipped).digest('hex');
  return { payloadGzip: gzipped, byteLength: gzipped.byteLength, sha256 };
}

export function computeSequenceCompleteness(
  sequences: readonly number[],
  opts: { expected?: readonly number[] } = {},
): {
  readonly firstSequence: number | null;
  readonly lastSequence: number | null;
  readonly completenessPct: string;
  readonly gaps: HistoryGap[];
} {
  if (sequences.length === 0) {
    return { firstSequence: null, lastSequence: null, completenessPct: '0.00', gaps: [] };
  }
  const unique = [...new Set(sequences)].sort((a, b) => a - b);
  const firstSequence = unique[0];
  const lastSequence = unique[unique.length - 1];
  if (firstSequence === undefined || lastSequence === undefined) {
    return { firstSequence: null, lastSequence: null, completenessPct: '0.00', gaps: [] };
  }
  const expected = opts.expected === undefined ? [] : [...new Set(opts.expected)].sort((a, b) => a - b);
  if (expected.length === 0) {
    return { firstSequence, lastSequence, completenessPct: '100.00', gaps: [] };
  }
  const held = new Set(unique);
  const gaps: HistoryGap[] = [];
  let present = 0;
  let run: { fromSequence: number; toSequence: number } | null = null;
  for (const seq of expected) {
    if (held.has(seq)) {
      present += 1;
      if (run) gaps.push(run);
      run = null;
    } else if (run) {
      run.toSequence = seq;
    } else {
      run = { fromSequence: seq, toSequence: seq };
    }
  }
  if (run) gaps.push(run);
  const total = BigInt(expected.length);
  const scaled = (BigInt(present) * 10_000n + total / 2n) / total;
  const whole = scaled / 100n;
  const frac = (scaled % 100n).toString().padStart(2, '0');
  return { firstSequence, lastSequence, completenessPct: `${whole}.${frac}`, gaps };
}

const SOURCE_WORDS = {
  own_book: {
    provenance: HISTORY_PROVENANCE,
    tradeId: 'Public tape id (the engine match sequence as a string; never an order or account id).',
    tradeSequence: 'Monotonic matching engine sequence number for this market.',
    side: 'Taker side: "buy" or "sell".',
    bookSequence: 'Matching engine book sequence at capture time.',
    candleOrder: 'engine sequence',
  },
  venue: {
    provenance: HISTORY_VENUE_PROVENANCE,
    tradeId: "The venue's own trade id for the print (never an order or account id).",
    tradeSequence:
      "INTAFACED's reading order for this market's prints: each print is numbered once, when first read. A gap in the manifest runs between two kept prints where the venue may have printed more.",
    side: 'Taker side as the venue publishes it: "buy", "sell", or null where the venue does not say.',
    bookSequence: "INTAFACED's capture number for this book snapshot.",
    candleOrder: 'trade time, then reading order',
  },
} as const satisfies Record<HistorySource, Record<string, string>>;

export function publishedHistorySchemas(source: HistorySource = 'own_book'): HistorySchemasResponse {
  const w = SOURCE_WORDS[source];
  const common = {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    format: 'ndjson',
    compression: 'gzip',
    checksumAlgorithm: 'sha256',
    provenance: w.provenance,
  } as const;
  return {
    provenance: w.provenance,
    schemas: [
      {
        kind: 'trades',
        ...common,
        fields: [
          { name: 'schemaVersion', type: 'string', description: 'Schema version identifier ("1").' },
          { name: 'symbol', type: 'string', description: 'Market symbol (e.g. BTC/USDT).' },
          { name: 'id', type: 'string', description: w.tradeId },
          { name: 'sequence', type: 'integer', description: w.tradeSequence },
          { name: 'side', type: 'string', description: w.side },
          { name: 'price', type: 'decimal_string', description: 'Execution price as an exact decimal string.' },
          { name: 'qty', type: 'decimal_string', description: 'Executed base quantity as an exact decimal string.' },
          { name: 'quoteAmount', type: 'decimal_string', description: 'Executed quote notional as an exact decimal string.' },
          { name: 'ts', type: 'iso8601_utc', description: 'UTC execution timestamp.' },
        ],
      },
      {
        kind: 'candles',
        ...common,
        fields: [
          { name: 'schemaVersion', type: 'string', description: 'Schema version identifier ("1").' },
          { name: 'symbol', type: 'string', description: 'Market symbol.' },
          { name: 'timeframe', type: 'string', description: 'Candle bucket interval ("1m").' },
          { name: 'openTimeMs', type: 'integer', description: 'Bucket start time in Unix milliseconds.' },
          { name: 'openTime', type: 'iso8601_utc', description: 'Bucket start time in UTC ISO-8601.' },
          { name: 'open', type: 'decimal_string', description: `First trade price in the bucket, ordered by ${w.candleOrder}.` },
          { name: 'high', type: 'decimal_string', description: 'Highest trade price in the bucket.' },
          { name: 'low', type: 'decimal_string', description: 'Lowest trade price in the bucket.' },
          { name: 'close', type: 'decimal_string', description: `Last trade price in the bucket, ordered by ${w.candleOrder}.` },
          { name: 'volume', type: 'decimal_string', description: 'Summed base trade quantity in the bucket.' },
        ],
      },
      {
        kind: 'book_snapshots',
        ...common,
        fields: [
          { name: 'schemaVersion', type: 'string', description: 'Schema version identifier ("1").' },
          { name: 'symbol', type: 'string', description: 'Market symbol.' },
          { name: 'sequence', type: 'integer', description: w.bookSequence },
          { name: 'capturedAt', type: 'iso8601_utc', description: 'UTC capture timestamp.' },
          { name: 'bids', type: 'array<[decimal_string, decimal_string]>', description: 'Bid levels [price, qty], highest price first.' },
          { name: 'asks', type: 'array<[decimal_string, decimal_string]>', description: 'Ask levels [price, qty], lowest price first.' },
        ],
      },
    ],
  };
}

export interface HistoryTradeRow extends Record<string, unknown> {
  readonly schemaVersion: string;
  readonly symbol: string;
  readonly id: string;
  readonly sequence: number;
  readonly side: OrderSide | null;
  readonly price: string;
  readonly qty: string;
  readonly quoteAmount: string;
  readonly ts: string;
}

export interface HistoryCandleRow extends Record<string, unknown> {
  readonly schemaVersion: string;
  readonly symbol: string;
  readonly timeframe: '1m';
  readonly openTimeMs: number;
  readonly openTime: string;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
}

export interface HistoryBookSnapshotRow extends Record<string, unknown> {
  readonly schemaVersion: string;
  readonly symbol: string;
  readonly sequence: number;
  readonly capturedAt: string;
  readonly bids: ReadonlyArray<readonly [string, string]>;
  readonly asks: ReadonlyArray<readonly [string, string]>;
}

const jsonColumn = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((val) => (typeof val === 'string' ? JSON.parse(val) : val), schema);
const pgBigint = z.union([z.string(), z.number()]).transform((v) => Number(v));

const datasetRecordSchema = z.object({
  id: z.string(),
  dataset_key: z.string(),
  market_id: z.string().nullable(),
  symbol: z.string(),
  kind: historyKindSchema,
  day: z.string(),
  window_start: z.coerce.date(),
  window_end: z.coerce.date(),
  schema_version: z.string(),
  row_count: z.coerce.number().int(),
  byte_length: z.coerce.number().int(),
  sha256: z.string(),
  first_sequence: pgBigint.nullable(),
  last_sequence: pgBigint.nullable(),
  completeness_pct: z.string(),
  gaps: jsonColumn(z.array(historyGapSchema)),
  provenance: z.string(),
  generated_at: z.coerce.date(),
});
type DatasetRecord = z.infer<typeof datasetRecordSchema>;

const correctionRecordSchema = z.object({
  id: z.string(),
  dataset_id: z.string(),
  sequence_from: pgBigint,
  sequence_to: pgBigint,
  reason: z.string(),
  superseding_dataset_id: z.string(),
  superseding_sha256: z.string(),
  created_at: z.coerce.date(),
});

const downloadRecordSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  kind: historyKindSchema,
  day: z.string(),
  sha256: z.string(),
  byte_length: z.coerce.number().int(),
  payload_gzip: z.instanceof(Uint8Array),
});

function presentManifest(row: DatasetRecord, corrections: readonly HistoryCorrection[]): HistoryDatasetManifest {
  const latestCorrection = corrections[corrections.length - 1] ?? null;
  return {
    id: row.id,
    key: row.dataset_key,
    symbol: row.symbol,
    kind: row.kind,
    day: row.day,
    windowStart: row.window_start.toISOString(),
    windowEnd: row.window_end.toISOString(),
    schemaVersion: row.schema_version,
    format: 'ndjson',
    compression: 'gzip',
    rowCount: row.row_count,
    byteLength: row.byte_length,
    sha256: row.sha256,
    firstSequence: row.first_sequence,
    lastSequence: row.last_sequence,
    completenessPct: Number(row.completeness_pct).toFixed(2),
    gaps: row.gaps,
    provenance: row.provenance,
    generatedAt: row.generated_at.toISOString(),
    supersededBy: latestCorrection ? latestCorrection.supersedingDatasetId : null,
    corrections: [...corrections],
    downloadPath: `/api/v1/history/datasets/${encodeURIComponent(row.id)}/download`,
  };
}

export interface HistoryDatasetDownload {
  readonly id: string;
  readonly symbol: string;
  readonly kind: HistoryDatasetKind;
  readonly day: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly fileName: string;
  readonly payloadGzip: Buffer;
}

function safeDownloadFileName(input: {
  readonly symbol: string;
  readonly kind: HistoryDatasetKind;
  readonly day: string;
  readonly id: string;
}): string {
  const safeSymbol = input.symbol.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'market';
  const suffix = input.id.slice(0, 8);
  return `${safeSymbol}-${input.kind}-${input.day}-${suffix}.ndjson.gz`;
}

export interface HistoryDatasetsPort {
  readonly bookIntervalMs: number | null;
  readonly source?: HistorySource;
  listDatasets(filter?: { symbol?: string; kind?: HistoryDatasetKind; day?: string }): Promise<HistoryDatasetManifest[]>;
  downloadDataset(id: string): Promise<HistoryDatasetDownload | null>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SqlHistoryDatasets implements HistoryDatasetsPort {
  readonly bookIntervalMs: number | null;
  readonly source: HistorySource;

  constructor(
    private readonly sql: Sql,
    opts: { bookIntervalMs?: number | null; source?: HistorySource } = {},
  ) {
    this.bookIntervalMs = opts.bookIntervalMs ?? null;
    this.source = opts.source ?? 'own_book';
  }

  async listDatasets(filter: { symbol?: string; kind?: HistoryDatasetKind; day?: string } = {}): Promise<HistoryDatasetManifest[]> {
    const rows = datasetRecordSchema.array().parse(
      await this.sql`
        SELECT id, dataset_key, market_id, symbol, kind, day, window_start, window_end,
               schema_version, row_count, byte_length, sha256, first_sequence, last_sequence,
               completeness_pct::text AS completeness_pct, gaps, provenance, generated_at
          FROM trade.history_datasets
         WHERE (${filter.symbol ?? null}::text IS NULL OR symbol = ${filter.symbol ?? null})
           AND (${filter.kind ?? null}::text IS NULL OR kind = ${filter.kind ?? null})
           AND (${filter.day ?? null}::text IS NULL OR day = ${filter.day ?? null})
         ORDER BY day DESC, symbol ASC, kind ASC, generated_at ASC
         LIMIT 200
      `,
    );
    if (rows.length === 0) return [];
    const corrections = await this.correctionsFor(rows.map((r) => r.id));
    return rows.map((row) => presentManifest(row, corrections.get(row.id) ?? []));
  }

  async downloadDataset(id: string): Promise<HistoryDatasetDownload | null> {
    if (!UUID_RE.test(id)) return null;
    const [row] = downloadRecordSchema.array().parse(
      await this.sql`
        SELECT id, symbol, kind, day, sha256, byte_length, payload_gzip
          FROM trade.history_datasets
         WHERE id = ${id}
         LIMIT 1
      `,
    );
    if (!row) return null;
    const payloadGzip = Buffer.from(row.payload_gzip);
    return {
      id: row.id,
      symbol: row.symbol,
      kind: row.kind,
      day: row.day,
      sha256: row.sha256,
      byteLength: row.byte_length,
      fileName: safeDownloadFileName({ symbol: row.symbol, kind: row.kind, day: row.day, id: row.id }),
      payloadGzip,
    };
  }

  private async correctionsFor(datasetIds: readonly string[]): Promise<Map<string, HistoryCorrection[]>> {
    const map = new Map<string, HistoryCorrection[]>();
    if (datasetIds.length === 0) return map;
    const ids = [...datasetIds];
    const rows = correctionRecordSchema.array().parse(
      await this.sql`
        SELECT c.id, c.dataset_id, c.sequence_from, c.sequence_to, c.reason,
               c.superseding_dataset_id, d.sha256 AS superseding_sha256, c.created_at
          FROM trade.history_corrections c
          INNER JOIN trade.history_datasets d ON d.id = c.superseding_dataset_id
         WHERE c.dataset_id = ANY(${ids})
         ORDER BY c.created_at ASC
      `,
    );
    for (const row of rows) {
      const list = map.get(row.dataset_id) ?? [];
      list.push({
        id: row.id,
        sequenceFrom: row.sequence_from,
        sequenceTo: row.sequence_to,
        reason: row.reason,
        supersedingDatasetId: row.superseding_dataset_id,
        supersedingSha256: row.superseding_sha256,
        createdAt: row.created_at.toISOString(),
      });
      map.set(row.dataset_id, list);
    }
    return map;
  }

  async upsertDataset(input: {
    readonly key: string;
    readonly marketId: string | null;
    readonly venueId?: string;
    readonly provenance?: string;
    readonly symbol: string;
    readonly kind: HistoryDatasetKind;
    readonly day: string;
    readonly windowStart: Date;
    readonly windowEnd: Date;
    readonly rows: readonly Record<string, unknown>[];
    readonly stats: ReturnType<typeof computeSequenceCompleteness>;
  }): Promise<HistoryDatasetManifest> {
    const encoded = encodeDeterministicNdjsonGzip(input.rows);
    const [row] = datasetRecordSchema.array().parse(
      await this.sql`
        INSERT INTO trade.history_datasets (
          dataset_key, market_id, venue_id, symbol, kind, day, window_start, window_end,
          schema_version, row_count, byte_length, sha256, first_sequence, last_sequence,
          completeness_pct, gaps, provenance, payload_gzip
        ) VALUES (
          ${input.key},
          ${input.marketId},
          ${input.venueId ?? null},
          ${input.symbol},
          ${input.kind},
          ${input.day},
          ${input.windowStart},
          ${input.windowEnd},
          ${HISTORY_SCHEMA_VERSION},
          ${input.rows.length},
          ${encoded.byteLength},
          ${encoded.sha256},
          ${input.stats.firstSequence},
          ${input.stats.lastSequence},
          ${input.stats.completenessPct}::numeric,
          ${JSON.stringify(input.stats.gaps)}::text::jsonb,
          ${input.provenance ?? HISTORY_PROVENANCE},
          ${encoded.payloadGzip}
        )
        ON CONFLICT (dataset_key) DO UPDATE SET
          row_count = EXCLUDED.row_count,
          byte_length = EXCLUDED.byte_length,
          sha256 = EXCLUDED.sha256,
          first_sequence = EXCLUDED.first_sequence,
          last_sequence = EXCLUDED.last_sequence,
          completeness_pct = EXCLUDED.completeness_pct,
          gaps = EXCLUDED.gaps,
          payload_gzip = EXCLUDED.payload_gzip,
          generated_at = CASE
            WHEN trade.history_datasets.sha256 = EXCLUDED.sha256 THEN trade.history_datasets.generated_at
            ELSE now()
          END
        -- A window still open keeps the file first published for it: a client that read the manifest then downloads
        -- the very bytes that manifest's sha256 names. The file is rebuilt once the window has closed.
        WHERE trade.history_datasets.window_end <= now()
        RETURNING id, dataset_key, market_id, symbol, kind, day, window_start, window_end,
                  schema_version, row_count, byte_length, sha256, first_sequence, last_sequence,
                  completeness_pct::text AS completeness_pct, gaps, provenance, generated_at
      `,
    );
    const [kept] = row
      ? [row]
      : datasetRecordSchema.array().parse(
          await this.sql`
            SELECT id, dataset_key, market_id, symbol, kind, day, window_start, window_end,
                   schema_version, row_count, byte_length, sha256, first_sequence, last_sequence,
                   completeness_pct::text AS completeness_pct, gaps, provenance, generated_at
              FROM trade.history_datasets
             WHERE dataset_key = ${input.key}
             LIMIT 1
          `,
        );
    if (!kept) {
      throw new TradeError('Historical dataset upsert returned no row', TRADE_HISTORY_DATASET_NOT_FOUND);
    }
    const corrections = await this.correctionsFor([kept.id]);
    return presentManifest(kept, corrections.get(kept.id) ?? []);
  }
}
