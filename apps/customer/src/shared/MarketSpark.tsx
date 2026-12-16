import { Sparkline, type Trend } from '@intafaced/ui/app';
import { dec } from '../data/decimal';
import { chartValue } from './chart-value';

const DAY_FLOOR_MS = 20 * 3_600_000;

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

export function MarketSpark({ points, times, trend }: { points: readonly (string | null)[]; times?: readonly number[]; trend: Trend }) {
  const shown = marketDirection(
    points.map((value, i) => ({ value, time: times?.[i] })),
    trend,
    { requireTimed: times !== undefined },
  ).trend;
  return <Sparkline points={points} times={times} interval={3_600_000} trend={shown} chartValue={chartValue} />;
}
