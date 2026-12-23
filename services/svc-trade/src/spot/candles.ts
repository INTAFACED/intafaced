import type { Sql } from 'postgres';
import { TIMEFRAME_MS, type Timeframe } from '@intafaced/exchange-contract';
import { parseAmount } from '@intafaced/ledger-client';
import { TradeError, type Candle } from './types.js';

const TRADE_CANDLES_FILL_LIMIT_UNSET = 'trade.candles_fill_limit_unset' as const;
const CANDLES_FILL_LIMIT_MAX = 1000;

const TRADE_CANDLES_RANGE_POINT_CAP = 'trade.candles_range_point_cap' as const;

/** External: Kraken returns at most the 720 most recent OHLC rows. Older rows are absent, never invented. */
export const OHLC_RECENT_ROW_CAP = 720;

class CandlesFillLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_CANDLES_FILL_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'CandlesFillLimitUnsetError';
  }
}

export interface QueryCandlesOpts {
  marketId: string;
  timeframe: Timeframe;
  limit?: number | null;
  sinceMs?: number;
}

function candleRangePointCount(timeframe: Timeframe, sinceMs: number, endMs: number): number {
  const span = TIMEFRAME_MS[timeframe];
  if (!Number.isInteger(sinceMs) || !Number.isInteger(endMs) || endMs <= sinceMs) return 0;
  const delta = endMs - sinceMs;
  return Math.floor((delta + span - 1) / span);
}

export function assertCandleRangeWithinCap(timeframe: Timeframe, sinceMs: number, endMs: number, cap: number): void {
  const points = candleRangePointCount(timeframe, sinceMs, endMs);
  if (points > cap) {
    throw new TradeError(`candle selection would return ${points} points, over the published cap of ${cap}`, TRADE_CANDLES_RANGE_POINT_CAP);
  }
}

export interface ExportedCandle extends Candle {
  readonly committed: boolean;
}

export function exportOhlcv(candles: readonly Candle[], timeframe: Timeframe, nowMs: number): ExportedCandle[] {
  const span = TIMEFRAME_MS[timeframe];
  const tagged = candles.map((candle) => ({
    openTimeMs: candle.openTimeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    committed: candle.openTimeMs + span <= nowMs,
  }));
  if (tagged.length <= OHLC_RECENT_ROW_CAP) return tagged;
  return tagged.slice(tagged.length - OHLC_RECENT_ROW_CAP);
}

function publishedFillCandleLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > CANDLES_FILL_LIMIT_MAX) {
    throw new CandlesFillLimitUnsetError('candles fill limit is unset — refuse to invent 500', TRADE_CANDLES_FILL_LIMIT_UNSET);
  }
  return value;
}

export async function queryCandlesFromFills(sql: Sql, opts: QueryCandlesOpts): Promise<Candle[]> {
  const capped = publishedFillCandleLimit(opts.limit);
  const spanMs = TIMEFRAME_MS[opts.timeframe];
  const sinceDate = opts.sinceMs !== undefined ? new Date(opts.sinceMs) : undefined;

  type CandleRow = { bucket_ms: string; open: string; high: string; low: string; close: string; volume: string };

  const bucketExpr = sql`(floor(extract(epoch from ts) * 1000 / ${spanMs}::bigint)::bigint * ${spanMs}::bigint)`;

  const rows = await sql<CandleRow[]>`
    SELECT bucket_ms::text                                              AS bucket_ms,
           (array_agg(price ORDER BY sequence ASC))[1]                  AS open,
           max(price)                                                   AS high,
           min(price)                                                   AS low,
           (array_agg(price ORDER BY sequence DESC))[1]                 AS close,
           sum(qty)                                                     AS volume
      FROM (
        SELECT ${bucketExpr} AS bucket_ms, f.price, f.qty, f.sequence
          FROM trade.fills f
          INNER JOIN trade.orders o ON o.id = f.order_id
          INNER JOIN trade.orders c ON c.id = f.counter_order_id
         WHERE f.market_id = ${opts.marketId}
           AND f.liquidity = 'taker'
           AND o.seeded = false
           AND c.seeded = false
           ${sinceDate ? sql`AND f.ts >= ${sinceDate}` : sql``}
      ) AS binned
     GROUP BY bucket_ms
     -- Newest buckets are the ones a chart opens on; LIMIT keeps those.
     ORDER BY bucket_ms DESC
     LIMIT ${capped}
  `;

  return rows
    .map((row) => ({
      openTimeMs: Number(row.bucket_ms),
      open: parseAmount(row.open),
      high: parseAmount(row.high),
      low: parseAmount(row.low),
      close: parseAmount(row.close),
      volume: parseAmount(row.volume),
    }))
    .reverse();
}
