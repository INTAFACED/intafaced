import type { ApiResult } from '../../../../../shared/api';
import { formatAmount, parseAmount } from '../../../../../shared/money';
import type { FeePoint } from './schemas';

export type Point = { period: string; assetCode: string; volume: string; count: number | null };

export type Preset = 'today' | '7d' | '30d' | 'custom';
const DAY = 86_400_000;
const dayStart = (ms: number) => new Date(Math.floor(ms / DAY) * DAY).toISOString();

export function windowFor(preset: Preset, now: number, custom: { from: string; to: string }): { from: string; to: string } | null {
  if (preset === 'today') return { from: dayStart(now), to: dayStart(now + DAY) };
  if (preset === '7d') return { from: dayStart(now - 6 * DAY), to: dayStart(now + DAY) };
  if (preset === '30d') return { from: dayStart(now - 29 * DAY), to: dayStart(now + DAY) };
  if (!custom.from || !custom.to || custom.from > custom.to) return null;
  return { from: `${custom.from}T00:00:00.000Z`, to: dayStart(Date.parse(`${custom.to}T00:00:00.000Z`) + DAY) };
}

export const MAX_PAGES = 6;
export async function readAll<T>(
  read: (
    cursor: string | undefined,
  ) => Promise<ApiResult<{ items: T[]; nextCursor: string | null; freshness: { asOf: string | null; lagSeconds: number | null } }>>,
): Promise<ApiResult<{ items: T[]; complete: boolean; freshness: { asOf: string | null; lagSeconds: number | null } }>> {
  const items: T[] = [];
  let cursor: string | undefined;
  let freshness: { asOf: string | null; lagSeconds: number | null } = { asOf: null, lagSeconds: null };
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await read(cursor);
    if (!result.ok) return result;
    items.push(...result.data.items);
    if (page === 0) freshness = result.data.freshness;
    if (!result.data.nextCursor) return { ok: true, data: { items, complete: true, freshness } };
    cursor = result.data.nextCursor;
  }
  return { ok: true, data: { items, complete: false, freshness } };
}

export function sumByAsset<T extends { assetCode: string }>(
  rows: readonly T[],
  pick: (row: T) => string,
): Array<{ assetCode: string; total: string }> {
  const totals = new Map<string, bigint>();
  for (const row of rows) totals.set(row.assetCode, (totals.get(row.assetCode) ?? 0n) + parseAmount(pick(row)));
  return [...totals]
    .map(([assetCode, total]) => ({ assetCode, total: formatAmount(total) }))
    .sort((a, b) => a.assetCode.localeCompare(b.assetCode));
}

export const assetsOf = (rows: ReadonlyArray<{ assetCode: string }>) => [...new Set(rows.map((r) => r.assetCode))].sort();

export function busiest(points: readonly Point[]): { period: string; count: number } | null {
  const byPeriod = new Map<string, number>();
  if (points.some((p) => p.count === null)) return null;
  for (const p of points) byPeriod.set(p.period, (byPeriod.get(p.period) ?? 0) + (p.count ?? 0));
  let best: { period: string; count: number } | null = null;
  for (const [period, count] of byPeriod)
    if (count > 0 && (!best || count > best.count || (count === best.count && period > best.period))) best = { period, count };
  return best;
}
export const totalCount = (points: readonly Point[]): number | null =>
  points.some((p) => p.count === null) ? null : points.reduce((n, p) => n + (p.count ?? 0), 0);
export const periodsWithSales = (points: readonly Point[]) =>
  new Set(points.filter((p) => parseAmount(p.volume) > 0n).map((p) => p.period)).size;

export const feeTotals = (points: readonly FeePoint[]) => ({
  gross: sumByAsset(points, (p) => p.gross),
  fees: sumByAsset(points, (p) => p.fees),
  net: sumByAsset(points, (p) => p.net),
  refunded: sumByAsset(points, (p) => p.refunded),
});
