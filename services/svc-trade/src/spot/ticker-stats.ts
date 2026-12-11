import type { Sql } from 'postgres';
import { div, parseAmount, type Amount } from '@intafaced/ledger-client';

const CARRY_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

export const TICKER_WINDOW_MS = 24 * 60 * 60 * 1000;
const SPARKLINE_BUCKET_MS = 60 * 60 * 1000;
const SPARKLINE_POINTS = 24;

export interface TickerStats24h {
  readonly open: Amount | null;
  readonly high: Amount | null;
  readonly low: Amount | null;
  readonly vwap: Amount | null;
  readonly baseVolume: Amount | null;
  readonly quoteVolume: Amount | null;
  readonly windowStart: number | null;
  readonly sparkline: readonly Amount[];
}

type StatsRow = {
  market_id: string;
  has_window: boolean;
  open: string | null;
  high: string | null;
  low: string | null;
  base_volume: string | null;
  quote_volume: string | null;
  first_ts_ms: string | null;
  carry_price: string | null;
  hours: Array<[string, string]> | null;
};

export function buildSparkline(opts: { nowMs: number; carryIn: Amount | null; closesByHour: ReadonlyMap<number, Amount> }): Amount[] {
  const currentHour = Math.floor(opts.nowMs / SPARKLINE_BUCKET_MS);
  const windowFirstHour = currentHour - (SPARKLINE_POINTS - 1);
  let first = windowFirstHour;
  let prev: Amount | null = opts.carryIn;
  let prevHour = Number.NEGATIVE_INFINITY;
  for (const [h, close] of opts.closesByHour) {
    if (h < windowFirstHour && h > prevHour) {
      prevHour = h;
      prev = close;
    }
  }
  if (prev === null) {
    const hours = [...opts.closesByHour.keys()].filter((h) => h >= windowFirstHour && h <= currentHour);
    if (hours.length === 0) return [];
    first = Math.min(...hours);
  }
  const out: Amount[] = [];
  for (let h = first; h <= currentHour; h += 1) {
    const close = opts.closesByHour.get(h) ?? prev;
    if (close === null || close === undefined) continue;
    out.push(close);
    prev = close;
  }
  return out;
}

export async function queryTickerStats(sql: Sql, marketIds: readonly string[], nowMs: number): Promise<Map<string, TickerStats24h>> {
  const result = new Map<string, TickerStats24h>();
  if (marketIds.length === 0) return result;

  const sinceMs = nowMs - TICKER_WINDOW_MS;
  const since = new Date(sinceMs);
  const carryFloor = new Date(sinceMs - CARRY_LOOKBACK_MS);
  const now = new Date(nowMs);
  const ids = [...new Set(marketIds)];

  const rows = await sql<StatsRow[]>`
    WITH base AS (
      SELECT f.market_id, f.price, f.qty, f.quote_amount, f.sequence, f.ts,
             floor(extract(epoch from f.ts) * 1000 / ${SPARKLINE_BUCKET_MS}::bigint)::bigint AS hour
        FROM trade.fills f
        INNER JOIN trade.orders o ON o.id = f.order_id
        INNER JOIN trade.orders c ON c.id = f.counter_order_id
       WHERE f.market_id = ANY(${ids}::uuid[])
         AND f.liquidity = 'taker'
         AND o.seeded = false
         AND c.seeded = false
         AND f.ts >= ${since}
         AND f.ts <= ${now}
    ),
    stats AS (
      SELECT market_id,
             (array_agg(price ORDER BY sequence ASC))[1] AS open,
             max(price)                                  AS high,
             min(price)                                  AS low,
             sum(qty)                                    AS base_volume,
             sum(quote_amount)                           AS quote_volume,
             floor(extract(epoch from min(ts)) * 1000)   AS first_ts_ms
        FROM base
       GROUP BY market_id
    ),
    hourly AS (
      SELECT market_id,
             json_agg(json_build_array(hour::text, close::text) ORDER BY hour) AS hours
        FROM (
          SELECT market_id, hour, (array_agg(price ORDER BY sequence DESC))[1] AS close
            FROM base
           GROUP BY market_id, hour
        ) h
       GROUP BY market_id
    )
    SELECT m.id::text                          AS market_id,
           (s.market_id IS NOT NULL)           AS has_window,
           s.open::text                        AS open,
           s.high::text                        AS high,
           s.low::text                         AS low,
           s.base_volume::text                 AS base_volume,
           s.quote_volume::text                AS quote_volume,
           s.first_ts_ms::text                 AS first_ts_ms,
           carry.price::text                   AS carry_price,
           hr.hours                            AS hours
      FROM unnest(${ids}::uuid[]) AS m(id)
      LEFT JOIN stats  s  ON s.market_id  = m.id
      LEFT JOIN hourly hr ON hr.market_id = m.id
      LEFT JOIN LATERAL (
        -- The last real print BEFORE the window: what a silent first hour repeats,
        -- and the proof that this market has a full 24 h of history behind it.
        SELECT f.price
          FROM trade.fills f
          INNER JOIN trade.orders o ON o.id = f.order_id
          INNER JOIN trade.orders c ON c.id = f.counter_order_id
         WHERE f.market_id = m.id
           AND f.liquidity = 'taker'
           AND o.seeded = false
           AND c.seeded = false
           AND f.ts < ${since}
           AND f.ts >= ${carryFloor}
         ORDER BY f.ts DESC, f.sequence DESC
         LIMIT 1
      ) carry ON true
  `;

  for (const row of rows) {
    const carryIn = row.carry_price === null ? null : parseAmount(row.carry_price);
    const closesByHour = new Map<number, Amount>();
    for (const [hour, close] of row.hours ?? []) closesByHour.set(Number(hour), parseAmount(close));
    const sparkline = buildSparkline({ nowMs, carryIn, closesByHour });

    const firstTradeMs = row.first_ts_ms === null ? null : Number(row.first_ts_ms);
    const windowStart = carryIn !== null ? sinceMs : firstTradeMs;

    if (!row.has_window) {
      result.set(row.market_id, {
        open: null,
        high: null,
        low: null,
        vwap: null,
        baseVolume: null,
        quoteVolume: null,
        windowStart,
        sparkline,
      });
      continue;
    }
    const baseVolume = parseAmount(row.base_volume ?? '0');
    const quoteVolume = parseAmount(row.quote_volume ?? '0');
    result.set(row.market_id, {
      open: row.open === null ? null : parseAmount(row.open),
      high: row.high === null ? null : parseAmount(row.high),
      low: row.low === null ? null : parseAmount(row.low),
      vwap: baseVolume > 0n ? div(quoteVolume, baseVolume) : null,
      baseVolume,
      quoteVolume,
      windowStart,
      sparkline,
    });
  }
  return result;
}

export function createTickerStatsReader(
  sql: Sql,
  opts: { ttlMs: number; maxEntries?: number },
): (marketIds: readonly string[], nowMs: number, newestPrintMs?: ReadonlyMap<string, number>) => Promise<Map<string, TickerStats24h>> {
  const maxEntries = opts.maxEntries ?? 2000;
  const cache = new Map<string, { at: number; stats: TickerStats24h }>();

  return async (marketIds, nowMs, newestPrintMs) => {
    const out = new Map<string, TickerStats24h>();
    const stale: string[] = [];
    for (const id of new Set(marketIds)) {
      const hit = cache.get(id);
      const printed = newestPrintMs?.get(id);
      const fresh = hit && nowMs - hit.at >= 0 && nowMs - hit.at < opts.ttlMs && (printed === undefined || printed < hit.at);
      if (hit && fresh) out.set(id, hit.stats);
      else stale.push(id);
    }
    if (stale.length > 0) {
      const fresh = await queryTickerStats(sql, stale, nowMs);
      if (cache.size + fresh.size > maxEntries) cache.clear();
      for (const [id, stats] of fresh) {
        cache.set(id, { at: nowMs, stats });
        out.set(id, stats);
      }
    }
    return out;
  };
}

export function percentageOf(change: Amount, open: Amount): Amount | null {
  if (open === 0n) return null;
  return div(change * 100n, open);
}
