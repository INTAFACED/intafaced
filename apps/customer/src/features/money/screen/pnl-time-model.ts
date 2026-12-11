import type { LotBookAnswer, PnlOverTime, PnlPoint } from '@intafaced/contracts/tax-lot-book';
import { PNL_BREAKDOWN_MAX_DAYS } from '@intafaced/contracts/tax-lot-book';
import { dec, maxOf, minOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Preferences } from '../../../shared/preferences';

export type { PnlOverTime, PnlPoint };
export const BREAKDOWN_MAX_DAYS = PNL_BREAKDOWN_MAX_DAYS;

const DAY = 86_400_000;

export const PNL_RANGES = ['1D', '1W', '1M', '1Y', 'all'] as const;
export type PnlRange = (typeof PNL_RANGES)[number];
const SPAN: Record<Exclude<PnlRange, 'all'>, number> = { '1D': DAY, '1W': 7 * DAY, '1M': 30 * DAY, '1Y': 365 * DAY };
const DEFAULT_RANGE: PnlRange = '1M';

export type RangeAsk =
  | { kind: 'preset'; range: PnlRange }
  | { kind: 'custom'; fromDay: string; toDay: string }
  | { kind: 'invalid' };

const DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayStart(day: string, offsetMinutes: number): number | null {
  const match = DAY_TEXT.exec(day);
  if (!match) return null;
  const [, y, m, d] = match;
  const utc = Date.UTC(Number(y), Number(m) - 1, Number(d));
  if (new Date(utc).toISOString().slice(0, 10) !== day) return null;
  return utc - offsetMinutes * 60_000;
}

export function rangeFromQuery(search: string): RangeAsk {
  const params = new URLSearchParams(search);
  const from = params.get('from');
  const to = params.get('to');
  if (from !== null || to !== null) {
    if (from === null || to === null || dayStart(from, 0) === null || dayStart(to, 0) === null || from > to) return { kind: 'invalid' };
    return { kind: 'custom', fromDay: from, toDay: to };
  }
  const raw = params.get('range');
  if (raw === null || raw === '') return { kind: 'preset', range: DEFAULT_RANGE };
  const range = PNL_RANGES.find((option) => option.toLowerCase() === raw.toLowerCase());
  return range ? { kind: 'preset', range } : { kind: 'invalid' };
}

export function offsetMinutes(zone: Preferences['timeZone'], now: number): number {
  if (zone === 'UTC') return 0;
  if (zone === 'UTC+8') return 480;
  return -new Date(now).getTimezoneOffset();
}

export function firstActivity(book: LotBookAnswer): string | null {
  const times = [...book.lots.map((lot) => lot.acquiredAt), ...book.sales.map((sale) => sale.disposedAt)];
  let first: number | null = null;
  for (const time of times) {
    const at = Date.parse(time);
    if (!Number.isNaN(at) && (first === null || at < first)) first = at;
  }
  return first === null ? null : new Date(first).toISOString();
}

export function resolveRange(ask: RangeAsk, now: number, offset: number, first: string | null): { from: string; to?: string } | null {
  if (ask.kind === 'invalid') return null;
  if (ask.kind === 'custom') {
    const from = dayStart(ask.fromDay, offset);
    const last = dayStart(ask.toDay, offset);
    if (from === null || last === null) return null;
    return { from: new Date(from).toISOString(), to: new Date(last + DAY).toISOString() };
  }
  if (ask.range !== 'all') return { from: new Date(now - SPAN[ask.range]).toISOString() };
  if (first === null) return null;
  const firstAt = Date.parse(first);
  const local = firstAt + offset * 60_000;
  return { from: new Date(local - (((local % DAY) + DAY) % DAY) - offset * 60_000).toISOString() };
}

export function rangeKey(ask: RangeAsk): string {
  return ask.kind === 'preset' ? ask.range : ask.kind === 'custom' ? `${ask.fromDay}..${ask.toDay}` : 'invalid';
}

export function rangeSearch(search: string, next: { range: PnlRange } | { fromDay: string; toDay: string }): string {
  const params = new URLSearchParams(search);
  params.delete('range');
  params.delete('from');
  params.delete('to');
  if ('range' in next) {
    if (next.range !== DEFAULT_RANGE) params.set('range', next.range);
  } else {
    params.set('from', next.fromDay);
    params.set('to', next.toDay);
  }
  return params.toString();
}

export function dayOf(at: string | number, offset: number): string {
  const ms = typeof at === 'number' ? at : Date.parse(at);
  return new Date(ms + offset * 60_000).toISOString().slice(0, 10);
}

export interface ChartPoint {
  x: string;
  y: string;
}

export interface PnlChart {
  runs: ChartPoint[][];
  zeroY: string | null;
  low: string;
  high: string;
}

export interface LinePoint {
  at: string;
  usd: string | null;
}

export function lineChart(points: readonly LinePoint[], width: number, height: number): PnlChart | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  const t0 = BigInt(Date.parse(first.at));
  const span = BigInt(Date.parse(last.at)) - t0;
  if (span <= 0n) return null;
  const known = points.flatMap((point) => {
    const usd = dec(point.usd);
    return usd === null ? [] : [usd];
  });
  const top = maxOf(known);
  const bottom = minOf(known);
  if (top === null || bottom === null) return null;
  const range: Scaled = top - bottom;
  const w = BigInt(width);
  const h = BigInt(height);
  const yOf = (value: Scaled) => (range === ZERO ? h / 2n : h - ((value - bottom) * h) / range);
  const runs: ChartPoint[][] = [];
  let run: ChartPoint[] = [];
  for (const point of points) {
    const usd = dec(point.usd);
    if (usd === null) {
      if (run.length > 0) runs.push(run);
      run = [];
      continue;
    }
    run.push({ x: String(((BigInt(Date.parse(point.at)) - t0) * w) / span), y: String(yOf(usd)) });
  }
  if (run.length > 0) runs.push(run);
  const zeroOnChart = ZERO >= bottom && ZERO <= top;
  return {
    runs,
    zeroY: zeroOnChart ? String(yOf(ZERO)) : null,
    low: points.find((p) => dec(p.usd) === bottom)!.usd!,
    high: points.find((p) => dec(p.usd) === top)!.usd!,
  };
}

export function pnlLinePoints(points: readonly PnlPoint[]): LinePoint[] {
  return points.map((point) => ({ at: point.at, usd: point.totalUsd }));
}

export function missingOf(points: readonly PnlPoint[]): { count: number; coins: PnlPoint['missing'] } {
  const seen = new Map<string, PnlPoint['missing'][number]>();
  let count = 0;
  for (const point of points) {
    if (point.totalUsd !== null) continue;
    count += 1;
    for (const item of point.missing) seen.set(`${item.assetId}|${item.reason}`, item);
  }
  return { count, coins: [...seen.values()].sort((a, b) => a.assetId.localeCompare(b.assetId) || a.reason.localeCompare(b.reason)) };
}

export type MarketKey =
  { kind: 'market'; market: string } | { kind: 'held' } | { kind: 'moved'; assetId: string } | { kind: 'swap'; assetId: string };

export function marketKey(key: string): MarketKey {
  if (key === 'held') return { kind: 'held' };
  if (key.startsWith('moved:')) return { kind: 'moved', assetId: key.slice('moved:'.length) };
  if (key.startsWith('swap:')) return { kind: 'swap', assetId: key.slice('swap:'.length) };
  return { kind: 'market', market: key };
}

export const BREAKDOWNS = ['asset', 'market', 'day'] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];

export function breakdownFromQuery(search: string): Breakdown {
  const raw = new URLSearchParams(search).get('by');
  return (BREAKDOWNS as readonly string[]).includes(raw ?? '') ? (raw as Breakdown) : 'asset';
}
