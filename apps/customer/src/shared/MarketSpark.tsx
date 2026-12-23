import { Sparkline, type Trend } from '@intafaced/ui/app';
import type { VenueDay } from '../data/venue-day';
import { dec } from '../data/decimal';
import { chartValue } from './chart-value';

const HOUR_MS = 3_600_000;
const DAY_FLOOR_MS = 20 * HOUR_MS;

/** The last trade's price stands until now. An old recording ends where it ends. */
function standsUntil(times: readonly number[] | undefined): number | undefined {
  const last = times?.at(-1);
  if (last === undefined) return undefined;
  const now = Date.now();
  return now > last && now - last < 25 * HOUR_MS ? now : last;
}

export function marketDirection(
  points: readonly { value: string | null; time?: number; open?: string }[],
  trend: Trend,
  { requireTimed = false, requireOpen = false } = {},
): { trend: Trend; baseline: string | null } {
  const flat = { trend: 'flat' as const, baseline: null };
  if (trend === 'flat') return flat;
  let first: { v: bigint; t: number | null; open?: string } | null = null;
  let last: { v: bigint; t: number | null } | null = null;
  let count = 0;
  let prev = -Infinity;
  let timed = points.length > 0;
  for (const p of points) {
    const t = p.time !== undefined && Number.isFinite(p.time) ? p.time : null;
    if (t === null || t <= prev) timed = false;
    else prev = t;
    const v = dec(p.value);
    if (v === null) continue;
    count++;
    first ??= { v, t, open: p.open };
    last = { v, t };
  }
  if (!first || !last || count < 2) return flat;
  if (requireTimed && (!timed || first.t === null || last.t === null)) return flat;
  if (first.t !== null && last.t !== null && last.t - first.t < DAY_FLOOR_MS) return flat;
  const openVal = first.open !== undefined ? dec(first.open) : null;
  const open = openVal !== null ? first.open! : null;
  if (requireOpen && open === null) return flat;
  const start = openVal ?? first.v;
  if ((trend === 'gain' && last.v <= start) || (trend === 'loss' && last.v >= start)) return flat;
  return { trend, baseline: open };
}

export function venueSpark(day?: VenueDay) {
  return { times: day?.opensAt?.map((v) => Date.parse(v)), opening: day?.candles?.find((bar) => bar?.closePrice != null)?.openPrice };
}

export const drawsSpark = (points: readonly (string | null)[] | undefined): points is readonly (string | null)[] =>
  points !== undefined && points.filter((value) => value !== null).length > 1;

export function MarketSpark({
  points,
  times,
  trend,
  opening,
}: {
  points: readonly (string | null)[];
  times?: readonly number[];
  trend: Trend;
  opening?: string;
}) {
  const start = points.findIndex((value) => value !== null);
  const until = standsUntil(times);
  const held =
    until !== undefined && until > (times?.at(-1) ?? Infinity) ? [{ value: points.findLast((v) => v !== null) ?? null, time: until }] : [];
  const shown = marketDirection(
    [...points.map((value, i) => ({ value, time: times?.[i], open: i === start ? opening : undefined })), ...held],
    trend,
    { requireTimed: times !== undefined },
  ).trend;
  return <Sparkline points={points} times={times} until={until} interval={HOUR_MS} trend={shown} chartValue={chartValue} />;
}
