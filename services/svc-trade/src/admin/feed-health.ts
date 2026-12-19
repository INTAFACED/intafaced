import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { requireOperator, TradeOpsError } from './common.js';
import { readChartScalars } from './chart-owner-values.js';

const FEED_STATES = ['live', 'delayed', 'stale', 'no_ticks', 'threshold_not_set'] as const;
export type FeedState = (typeof FEED_STATES)[number];

export const FEED_GAP_WINDOW_MAX_MINUTES = 1_440;
const FEED_LIST_MAX = 200;
const MAX_MARKETS = 500;
const BUCKET_MS = 60_000;

export const FEED_WATCH_INTERVAL_MS = 5_000;

const FEED_SYMBOL_UNKNOWN = 'trade.feed.symbol_unknown' as const;

export interface FeedRow {
  readonly symbol: string;
  readonly test: boolean;
  readonly lastTickAt: string | null;
  readonly ageSeconds: number | null;
  readonly state: FeedState;
}

export interface FeedWatcherView {
  readonly intervalMs: number;
  readonly writing: boolean;
}

export interface FeedListView {
  readonly asOf: string;
  readonly staleAgeSeconds: number | null;
  readonly delayedAgeSeconds: number | null;
  readonly watcher: FeedWatcherView;
  readonly markets: readonly FeedRow[];
}

export interface FeedGap {
  readonly from: string;
  readonly to: string;
  readonly minutes: number;
}

export interface FeedEvent {
  readonly id: string;
  readonly kind: 'drop' | 'reconnect';
  readonly at: string;
  readonly observedAt: string;
  readonly reason: string;
  readonly actor: 'system';
}

export interface FeedMarketView extends FeedListView {
  readonly market: FeedRow;
  readonly gapWindowMinutes: number;
  readonly gaps: readonly FeedGap[];
  readonly gapsTruncated: boolean;
  readonly journal: readonly FeedEvent[];
}

export interface FeedHealthDeps {
  readonly sql: Sql;
  readonly now: () => Date;
}

type TickRow = { symbol: string; test: boolean; market_id: string; last_tick: Date | null };

async function readTicks(sql: Sql, symbol?: string): Promise<TickRow[]> {
  return sql<TickRow[]>`
    SELECT m.id::text AS market_id, m.symbol, m.test, t.last_tick
      FROM trade.markets m
      LEFT JOIN LATERAL (
        SELECT max(f.ts) AS last_tick
          FROM trade.fills f
          JOIN trade.orders o ON o.id = f.order_id
          JOIN trade.orders c ON c.id = f.counter_order_id
         WHERE f.market_id = m.id AND f.liquidity = 'taker' AND o.seeded = false AND c.seeded = false
      ) t ON true
     WHERE m.kind = 'spot' AND m.paper = false
       ${symbol === undefined ? sql`` : sql`AND m.symbol = ${symbol}`}
     ORDER BY m.symbol
     LIMIT ${MAX_MARKETS}`;
}

export interface FeedAges {
  readonly staleSeconds: number | null;
  readonly delayedSeconds: number | null;
}

async function readAges(sql: Sql): Promise<FeedAges> {
  const { values } = await readChartScalars(sql);
  return { staleSeconds: values.staleAgeSeconds, delayedSeconds: values.delayedBoundarySeconds };
}

export function feedStateOf(lastTick: Date | null, ages: FeedAges, now: Date): Omit<FeedRow, 'symbol' | 'test'> {
  if (lastTick === null) return { lastTickAt: null, ageSeconds: null, state: 'no_ticks' };
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - lastTick.getTime()) / 1000));
  const { staleSeconds, delayedSeconds } = ages;
  const state: FeedState =
    staleSeconds === null
      ? 'threshold_not_set'
      : ageSeconds > staleSeconds
        ? 'stale'
        : delayedSeconds !== null && ageSeconds > delayedSeconds
          ? 'delayed'
          : 'live';
  return { lastTickAt: lastTick.toISOString(), ageSeconds, state };
}

export function candleGaps(
  filled: ReadonlySet<number>,
  firstTickMs: number | null,
  windowStartMs: number,
  nowMs: number,
): { gaps: FeedGap[]; truncated: boolean } {
  if (firstTickMs === null) return { gaps: [], truncated: false };
  const start = Math.max(Math.floor(windowStartMs / BUCKET_MS), Math.floor(firstTickMs / BUCKET_MS)) * BUCKET_MS;
  const openBucket = Math.floor(nowMs / BUCKET_MS) * BUCKET_MS;
  const runs: FeedGap[] = [];
  let runStart: number | null = null;
  const close = (end: number) => {
    if (runStart === null) return;
    runs.push({
      from: new Date(runStart).toISOString(),
      to: new Date(end).toISOString(),
      minutes: (end - runStart) / BUCKET_MS,
    });
    runStart = null;
  };
  for (let bucket = start; bucket < openBucket; bucket += BUCKET_MS) {
    if (filled.has(bucket)) close(bucket);
    else runStart ??= bucket;
  }
  close(openBucket);
  runs.reverse();
  return { gaps: runs.slice(0, FEED_LIST_MAX), truncated: runs.length > FEED_LIST_MAX };
}

type EventRow = { id: string; kind: 'drop' | 'reconnect'; at: Date; observed_at: Date; reason: string; actor: 'system' };

function eventView(row: EventRow): FeedEvent {
  return {
    id: row.id,
    kind: row.kind,
    at: row.at.toISOString(),
    observedAt: row.observed_at.toISOString(),
    reason: row.reason,
    actor: row.actor,
  };
}

export class FeedHealthDesk {
  constructor(private readonly deps: FeedHealthDeps) {}

  async list(principal: Principal): Promise<FeedListView> {
    requireOperator(principal);
    const { sql } = this.deps;
    const ages = await readAges(sql);
    const now = this.deps.now();
    const rows = await readTicks(sql);
    return {
      asOf: now.toISOString(),
      staleAgeSeconds: ages.staleSeconds,
      delayedAgeSeconds: ages.delayedSeconds,
      watcher: { intervalMs: FEED_WATCH_INTERVAL_MS, writing: ages.staleSeconds !== null },
      markets: rows.map((row) => ({ symbol: row.symbol, test: row.test, ...feedStateOf(row.last_tick, ages, now) })),
    };
  }

  async market(principal: Principal, input: { symbol: string; gapWindowMinutes: number }): Promise<FeedMarketView> {
    requireOperator(principal);
    const { sql } = this.deps;
    const window = input.gapWindowMinutes;
    if (!Number.isInteger(window) || window < 1 || window > FEED_GAP_WINDOW_MAX_MINUTES) {
      throw new TradeOpsError('trade.feed.gap_window_invalid', `the gap window is 1 to ${FEED_GAP_WINDOW_MAX_MINUTES} minutes`);
    }
    const ages = await readAges(sql);
    const now = this.deps.now();
    const [row] = await readTicks(sql, input.symbol);
    if (!row) throw new TradeOpsError(FEED_SYMBOL_UNKNOWN, `no spot market ${input.symbol}`);
    const windowStart = new Date(now.getTime() - window * BUCKET_MS);
    const [first] = await sql<Array<{ first_tick: Date | null }>>`
      SELECT min(f.ts) AS first_tick
        FROM trade.fills f
        JOIN trade.orders o ON o.id = f.order_id
        JOIN trade.orders c ON c.id = f.counter_order_id
       WHERE f.market_id = ${row.market_id}::uuid AND f.liquidity = 'taker' AND o.seeded = false AND c.seeded = false`;
    const buckets = await sql<Array<{ bucket_ms: string }>>`
      SELECT DISTINCT (floor(extract(epoch from f.ts) * 1000 / ${BUCKET_MS}::bigint)::bigint * ${BUCKET_MS}::bigint)::text AS bucket_ms
        FROM trade.fills f
        JOIN trade.orders o ON o.id = f.order_id
        JOIN trade.orders c ON c.id = f.counter_order_id
       WHERE f.market_id = ${row.market_id}::uuid AND f.liquidity = 'taker' AND o.seeded = false AND c.seeded = false
         AND f.ts >= ${windowStart}`;
    const filled = new Set(buckets.map((b) => Number(b.bucket_ms)));
    const { gaps, truncated } = candleGaps(filled, first?.first_tick?.getTime() ?? null, windowStart.getTime(), now.getTime());
    const journal = await sql<EventRow[]>`
      SELECT id::text AS id, kind, at, observed_at, reason, actor
        FROM trade.feed_events WHERE symbol = ${row.symbol}
       ORDER BY feed_events.id DESC LIMIT ${FEED_LIST_MAX}`;
    const market = { symbol: row.symbol, test: row.test, ...feedStateOf(row.last_tick, ages, now) };
    return {
      asOf: now.toISOString(),
      staleAgeSeconds: ages.staleSeconds,
      delayedAgeSeconds: ages.delayedSeconds,
      watcher: { intervalMs: FEED_WATCH_INTERVAL_MS, writing: ages.staleSeconds !== null },
      markets: [market],
      market,
      gapWindowMinutes: window,
      gaps,
      gapsTruncated: truncated,
      journal: journal.map(eventView),
    };
  }
}

export interface FeedWatchResult {
  readonly checked: number;
  readonly drops: number;
  readonly reconnects: number;
  readonly boundaryUnset: boolean;
}

export async function runFeedWatchTick(sql: Sql, now: Date = new Date()): Promise<FeedWatchResult> {
  const ages = await readAges(sql);
  const boundarySeconds = ages.staleSeconds;
  if (boundarySeconds === null) return { checked: 0, drops: 0, reconnects: 0, boundaryUnset: true };
  const rows = await readTicks(sql);
  let drops = 0;
  let reconnects = 0;
  let checked = 0;
  for (const row of rows) {
    if (row.last_tick === null) continue;
    checked += 1;
    const { state, ageSeconds } = feedStateOf(row.last_tick, ages, now);
    const lastTick = row.last_tick;
    const wrote = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.feed_events:${row.symbol}`}, 0))`;
      const [last] = await tx<Array<{ kind: string; at: Date; boundary_seconds: number }>>`
        SELECT kind, at, boundary_seconds FROM trade.feed_events WHERE symbol = ${row.symbol} ORDER BY id DESC LIMIT 1`;
      const droppedTickMs = last?.kind === 'drop' ? last.at.getTime() - last.boundary_seconds * 1000 : null;
      if (state === 'stale' && last?.kind !== 'drop') {
        const at = new Date(lastTick.getTime() + boundarySeconds * 1000);
        await tx`
          INSERT INTO trade.feed_events (symbol, kind, at, observed_at, reason, actor, age_seconds, boundary_seconds)
          VALUES (${row.symbol}, 'drop', ${at}, ${now},
                  ${`No candle tick for ${ageSeconds} s, past the owner's ${boundarySeconds} s stale age; last tick ${lastTick.toISOString()}`},
                  'system', ${ageSeconds}, ${boundarySeconds})`;
        return 'drop';
      }
      if ((state === 'live' || state === 'delayed') && droppedTickMs !== null && lastTick.getTime() > droppedTickMs) {
        const quietSeconds = Math.round((lastTick.getTime() - droppedTickMs) / 1000);
        await tx`
          INSERT INTO trade.feed_events (symbol, kind, at, observed_at, reason, actor, age_seconds, boundary_seconds)
          VALUES (${row.symbol}, 'reconnect', ${lastTick}, ${now},
                  ${`Candle ticks resumed after ${quietSeconds} s without one`}, 'system', ${ageSeconds}, ${boundarySeconds})`;
        return 'reconnect';
      }
      return null;
    });
    if (wrote === 'drop') drops += 1;
    if (wrote === 'reconnect') reconnects += 1;
  }
  return { checked, drops, reconnects, boundaryUnset: false };
}
