import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import type { Queryable } from '@intafaced/db';
import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';

export const LAKE_KINDS = ['tick', 'book', 'fill'] as const;
export type LakeKind = (typeof LAKE_KINDS)[number];

export interface LakeRow {
  readonly sourceKey: string;
  readonly kind: LakeKind;
  readonly symbol: string;
  readonly observedAt: string;
  readonly payload: Record<string, JsonValue>;
}

export interface LakePass {
  readonly symbol: string;
  readonly kind: LakeKind;
  readonly at: string;
  readonly ok: boolean;
  readonly reason: string | null;
}

export interface CaptureChange {
  readonly id: string;
  readonly symbol: string;
  readonly capturing: boolean;
  readonly reason: string;
  readonly actor: string;
  readonly key: string;
  readonly at: string;
}

export interface LakeStore {
  write(rows: readonly LakeRow[], passes: readonly LakePass[]): Promise<void>;
  passes(symbol: string, kind: LakeKind, sinceIso: string): Promise<readonly LakePass[]>;
  extent(symbol: string, kind: LakeKind): Promise<{ count: number; first: string | null; last: string | null }>;
  latest(symbol: string, kind: LakeKind, limit: number): Promise<readonly LakeRow[]>;
  lastFillMs(symbol: string): Promise<number | null>;
  purge(cutoffIso: string): Promise<void>;
  change(input: Omit<CaptureChange, 'id'>): Promise<CaptureChange>;
  changes(symbol: string, limit: number): Promise<readonly CaptureChange[]>;
}

export interface LakeSettings {
  readonly symbols: readonly string[];
  readonly captureSeconds: number | null;
  readonly retentionDays: number | null;
}

const price = z.string().regex(/^\d+(\.\d{1,18})?$/);
const tickerBody = z
  .object({ symbol: z.string(), bid: price.nullable(), ask: price.nullable(), last: price.nullable().optional() })
  .passthrough();
const bookBody = z.object({
  bids: z.array(z.tuple([price, price])),
  asks: z.array(z.tuple([price, price])),
  nonce: z.number().int().nullable().optional(),
});
const tradesBody = z.array(z.object({ id: z.string(), timestamp: z.number().int(), side: z.enum(['buy', 'sell']), price, amount: price }));

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

const TRADES_PER_PASS = 500;
const BOOK_DEPTH = 10;
const PURGE_EVERY_MS = 300_000;
const CHANGE_CACHE_MS = 30_000;
const lastPurgeByStore = new WeakMap<LakeStore, number>();

export async function capturePass(input: {
  readonly tradeUrl: string;
  readonly settings: LakeSettings;
  readonly store: LakeStore;
  readonly now: () => number;
  readonly fetch?: Fetch;
}): Promise<{ rows: number; holes: number }> {
  const base = input.tradeUrl.replace(/\/+$/, '');
  const fetchImpl: Fetch = input.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const get = async (path: string): Promise<unknown> => {
    const res = await fetchImpl(`${base}${path}`, { signal: AbortSignal.timeout(5_000) });
    if (res.status !== 200) throw new Error(`answered ${res.status}`);
    return res.json();
  };
  const at = new Date(input.now()).toISOString();
  const rows: LakeRow[] = [];
  const passes: LakePass[] = [];
  let holes = 0;
  for (const symbol of input.settings.symbols) {
    const [latestChange] = await input.store.changes(symbol, 1);
    if (latestChange && !latestChange.capturing) continue;
    const s = encodeURIComponent(symbol);
    const hole = (kind: LakeKind, reason: string) => {
      holes += 1;
      passes.push({ symbol, kind, at, ok: false, reason: reason.slice(0, 200) });
    };
    try {
      const t = tickerBody.parse(await get(`/api/v1/ticker/${s}`));
      rows.push({
        sourceKey: `tick:${symbol}:${at}`,
        kind: 'tick',
        symbol,
        observedAt: at,
        payload: { status: 'measured', kind: 'tick', marketId: symbol, capturedAt: at, bid: t.bid, ask: t.ask, last: t.last ?? null },
      });
      passes.push({ symbol, kind: 'tick', at, ok: true, reason: null });
    } catch (err) {
      hole('tick', `the ticker read failed: ${(err as Error).message}`);
    }
    try {
      const b = bookBody.parse(await get(`/api/v1/orderbook/${s}?limit=${BOOK_DEPTH}`));
      rows.push({
        sourceKey: `book:${symbol}:${at}`,
        kind: 'book',
        symbol,
        observedAt: at,
        payload: {
          status: 'measured',
          kind: 'book',
          marketId: symbol,
          capturedAt: at,
          occupancy: b.bids.length === 0 && b.asks.length === 0 ? 'empty' : 'populated',
          sequence: b.nonce ?? null,
          bids: b.bids,
          asks: b.asks,
        },
      });
      passes.push({ symbol, kind: 'book', at, ok: true, reason: null });
    } catch (err) {
      hole('book', `the order book read failed: ${(err as Error).message}`);
    }
    try {
      const since = await input.store.lastFillMs(symbol);
      const fromMs = since ?? input.now() - input.settings.captureSeconds! * 1000;
      const prints = tradesBody.parse(await get(`/api/v1/trades/${s}?limit=${TRADES_PER_PASS}&since=${fromMs}`));
      for (const p of prints) {
        rows.push({
          sourceKey: `fill:${symbol}:${p.id}`,
          kind: 'fill',
          symbol,
          observedAt: new Date(p.timestamp).toISOString(),
          payload: {
            status: 'measured',
            kind: 'fill',
            marketId: symbol,
            capturedAt: at,
            ts: new Date(p.timestamp).toISOString(),
            side: p.side,
            price: p.price,
            quantity: p.amount,
          },
        });
      }
      passes.push({ symbol, kind: 'fill', at, ok: true, reason: null });
    } catch (err) {
      hole('fill', `the trades read failed: ${(err as Error).message}`);
    }
  }
  if (rows.length > 0 || passes.length > 0) {
    await input.store.write(rows, passes);
  }
  if (input.settings.retentionDays !== null) {
    const nowMs = input.now();
    const lastPurge = lastPurgeByStore.get(input.store);
    if (lastPurge === undefined || nowMs < lastPurge || nowMs - lastPurge >= PURGE_EVERY_MS) {
      lastPurgeByStore.set(input.store, nowMs);
      await input.store.purge(new Date(nowMs - input.settings.retentionDays * 86_400_000).toISOString());
    }
  }
  return { rows: rows.length, holes };
}

export interface CoverageRange {
  readonly from: string;
  readonly to: string;
}

export function coverageOf(passes: readonly LakePass[], captureSeconds: number): { ranges: CoverageRange[]; holes: CoverageRange[] } {
  const timeline = passes.map((p) => ({ t: Date.parse(p.at), ok: p.ok })).sort((a, b) => a.t - b.t || Number(b.ok) - Number(a.ok));
  const ranges: CoverageRange[] = [];
  const holes: CoverageRange[] = [];
  const limit = 2 * captureSeconds * 1000;
  let start: number | null = null;
  let prev: number | null = null;
  let failedSince = false;
  for (const { t, ok } of timeline) {
    if (!ok) {
      failedSince = prev !== null;
      continue;
    }
    if (prev !== null && (failedSince || t - prev > limit)) {
      ranges.push({ from: new Date(start!).toISOString(), to: new Date(prev).toISOString() });
      holes.push({ from: new Date(prev).toISOString(), to: new Date(t).toISOString() });
      start = t;
    }
    if (start === null) start = t;
    prev = t;
    failedSince = false;
  }
  if (start !== null && prev !== null) ranges.push({ from: new Date(start).toISOString(), to: new Date(prev).toISOString() });
  return { ranges, holes };
}

export function createMemoryLakeStore(): LakeStore {
  const rows = new Map<string, LakeRow>();
  const passes: LakePass[] = [];
  const changes: CaptureChange[] = [];
  const of = (symbol: string, kind: LakeKind) => [...rows.values()].filter((r) => r.symbol === symbol && r.kind === kind);
  return {
    async write(newRows, newPasses) {
      for (const r of newRows) if (!rows.has(r.sourceKey)) rows.set(r.sourceKey, r);
      passes.push(...newPasses);
    },
    async passes(symbol, kind, sinceIso) {
      return passes.filter((p) => p.symbol === symbol && p.kind === kind && p.at >= sinceIso);
    },
    async extent(symbol, kind) {
      const list = of(symbol, kind)
        .map((r) => r.observedAt)
        .sort();
      return { count: list.length, first: list[0] ?? null, last: list.at(-1) ?? null };
    },
    async latest(symbol, kind, limit) {
      return of(symbol, kind)
        .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
        .slice(0, limit);
    },
    async lastFillMs(symbol) {
      const last = of(symbol, 'fill')
        .map((r) => Date.parse(r.observedAt))
        .sort((a, b) => b - a)[0];
      return last ?? null;
    },
    async purge(cutoffIso) {
      for (const [k, r] of rows) if (r.observedAt < cutoffIso) rows.delete(k);
      for (let i = passes.length - 1; i >= 0; i -= 1) if (passes[i]!.at < cutoffIso) passes.splice(i, 1);
    },
    async change(input) {
      const prior = changes.find((c) => c.key === input.key);
      if (prior) return prior;
      const row = { ...input, id: randomUUID() };
      changes.push(row);
      return row;
    },
    async changes(symbol, limit) {
      return changes
        .filter((c) => c.symbol === symbol)
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, limit);
    },
  };
}

const iso = (v: Date | string) => (v instanceof Date ? v : new Date(v)).toISOString();

export function createPostgresLakeStore(sql: Sql): LakeStore {
  const lastFillCache = new Map<string, number | null>();
  const latestChangeCache = new Map<string, { at: number; rows: readonly CaptureChange[] }>();

  const insertRows = async (q: Queryable, rows: readonly LakeRow[]) => {
    await q`
      INSERT INTO quant.lake_rows (source_key, kind, symbol, observed_at, payload)
      SELECT r.source_key, r.kind, r.symbol, r.observed_at, r.payload
        FROM unnest(
          ${q.array(rows.map((r) => r.sourceKey))}::text[],
          ${q.array(rows.map((r) => r.kind))}::text[],
          ${q.array(rows.map((r) => r.symbol))}::text[],
          ${q.array(rows.map((r) => r.observedAt))}::timestamptz[],
          ${q.array(rows.map((r) => JSON.stringify(r.payload)))}::jsonb[]
        ) AS r(source_key, kind, symbol, observed_at, payload)
      ON CONFLICT (source_key) DO NOTHING`;
  };

  const insertPasses = async (q: Queryable, passes: readonly LakePass[]) => {
    await q`
      INSERT INTO quant.lake_passes (symbol, kind, at, ok, reason)
      SELECT p.symbol, p.kind, p.at, p.ok, NULLIF(p.reason, '')
        FROM unnest(
          ${q.array(passes.map((p) => p.symbol))}::text[],
          ${q.array(passes.map((p) => p.kind))}::text[],
          ${q.array(passes.map((p) => p.at))}::timestamptz[],
          ${q.array(passes.map((p) => p.ok))}::boolean[],
          ${q.array(passes.map((p) => p.reason ?? ''))}::text[]
        ) AS p(symbol, kind, at, ok, reason)
      ON CONFLICT DO NOTHING`;
  };

  return {
    async write(rows, passes) {
      if (rows.length === 0 && passes.length === 0) return;
      if (rows.length > 0 && passes.length > 0) {
        await sql.begin(async (tx) => {
          await insertRows(tx, rows);
          await insertPasses(tx, passes);
        });
      } else if (rows.length > 0) {
        await insertRows(sql, rows);
      } else {
        await insertPasses(sql, passes);
      }
      for (const r of rows) {
        if (r.kind !== 'fill') continue;
        const ms = Date.parse(r.observedAt);
        if (!Number.isFinite(ms)) continue;
        const prev = lastFillCache.get(r.symbol);
        if (prev === undefined || prev === null || ms > prev) lastFillCache.set(r.symbol, ms);
      }
    },
    async passes(symbol, kind, sinceIso) {
      const rows = await sql<{ at: Date; ok: boolean; reason: string | null }[]>`
        SELECT at, ok, reason FROM quant.lake_passes WHERE symbol = ${symbol} AND kind = ${kind} AND at >= ${sinceIso} ORDER BY at`;
      return rows.map((r) => ({ symbol, kind, at: iso(r.at), ok: r.ok, reason: r.reason }));
    },
    async extent(symbol, kind) {
      const [row] = await sql<{ count: string; first: Date | null; last: Date | null }[]>`
        SELECT count(*)::text AS count, min(observed_at) AS first, max(observed_at) AS last
        FROM quant.lake_rows WHERE symbol = ${symbol} AND kind = ${kind}`;
      return { count: Number(row?.count ?? 0), first: row?.first ? iso(row.first) : null, last: row?.last ? iso(row.last) : null };
    },
    async latest(symbol, kind, limit) {
      const rows = await sql<{ source_key: string; observed_at: Date; payload: Record<string, JsonValue> }[]>`
        SELECT source_key, observed_at, payload FROM quant.lake_rows WHERE symbol = ${symbol} AND kind = ${kind}
        ORDER BY observed_at DESC, source_key DESC LIMIT ${limit}`;
      return rows.map((r) => ({ sourceKey: r.source_key, kind, symbol, observedAt: iso(r.observed_at), payload: r.payload }));
    },
    async lastFillMs(symbol) {
      if (lastFillCache.has(symbol)) return lastFillCache.get(symbol) ?? null;
      const [row] = await sql<{ last: Date | null }[]>`
        SELECT max(observed_at) AS last FROM quant.lake_rows WHERE symbol = ${symbol} AND kind = 'fill'`;
      const ms = row?.last ? new Date(row.last).getTime() : null;
      lastFillCache.set(symbol, ms);
      return ms;
    },
    async purge(cutoffIso) {
      await sql`DELETE FROM quant.lake_rows WHERE observed_at < ${cutoffIso}`;
      await sql`DELETE FROM quant.lake_passes WHERE at < ${cutoffIso}`;
      lastFillCache.clear();
    },
    async change(input) {
      latestChangeCache.delete(input.symbol);
      const [row] = await sql<{ id: string; at: Date }[]>`
        INSERT INTO quant.lake_capture_changes (id, symbol, capturing, reason, actor, write_key, at)
        VALUES (${randomUUID()}, ${input.symbol}, ${input.capturing}, ${input.reason}, ${input.actor}, ${input.key}, ${input.at})
        ON CONFLICT (write_key) DO NOTHING RETURNING id, at`;
      latestChangeCache.delete(input.symbol);
      if (row) return { ...input, id: row.id, at: iso(row.at) };
      const [kept] = await sql<
        { id: string; symbol: string; capturing: boolean; reason: string; actor: string; write_key: string; at: Date }[]
      >`
        SELECT * FROM quant.lake_capture_changes WHERE write_key = ${input.key}`;
      return {
        id: kept!.id,
        symbol: kept!.symbol,
        capturing: kept!.capturing,
        reason: kept!.reason,
        actor: kept!.actor,
        key: kept!.write_key,
        at: iso(kept!.at),
      };
    },
    async changes(symbol, limit) {
      if (limit === 1) {
        const cached = latestChangeCache.get(symbol);
        if (cached && Date.now() - cached.at < CHANGE_CACHE_MS) return cached.rows;
      }
      const rows = await sql<
        { id: string; symbol: string; capturing: boolean; reason: string; actor: string; write_key: string; at: Date }[]
      >`
        SELECT * FROM quant.lake_capture_changes WHERE symbol = ${symbol} ORDER BY at DESC LIMIT ${limit}`;
      const mapped = rows.map((r) => ({
        id: r.id,
        symbol: r.symbol,
        capturing: r.capturing,
        reason: r.reason,
        actor: r.actor,
        key: r.write_key,
        at: iso(r.at),
      }));
      if (limit === 1) latestChangeCache.set(symbol, { at: Date.now(), rows: mapped });
      return mapped;
    },
  };
}
