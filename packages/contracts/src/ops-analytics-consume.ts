import { assertMetricPoint } from './ops-analytics.js';
import type { CubePoint } from './ops-analytics-cube.js';

export type ConsumeOk = {
  readonly status: 'ok';
  readonly points: readonly CubePoint[];
};

export type ConsumeRefuse = {
  readonly status: 'refuse';
  readonly reason: string;
};

export type ConsumeEmpty = {
  readonly status: 'empty';
};

export type ConsumeResult = ConsumeOk | ConsumeRefuse | ConsumeEmpty;

export function consumeCubePoints(points: readonly CubePoint[]): ConsumeResult {
  if (points.length === 0) return { status: 'empty' };
  const out: CubePoint[] = [];
  for (const p of points) {
    const check = assertMetricPoint(p.metricId, p.value);
    if (!check.ok) {
      return { status: 'refuse', reason: `${p.metricId}: ${check.reason}` };
    }
    out.push(p);
  }
  return { status: 'ok', points: out };
}

export function consumeCubePointsForMetrics(
  points: readonly CubePoint[],
  metricIds: ReadonlySet<string> | readonly string[],
): ConsumeResult {
  const set = metricIds instanceof Set ? metricIds : new Set(metricIds);
  if (set.size === 0) return { status: 'empty' };
  const filtered = points.filter((p) => set.has(p.metricId));
  return consumeCubePoints(filtered);
}

export type ConsumeSummary = {
  readonly status: ConsumeResult['status'];
  readonly pointCount: number;
  readonly reason: string | null;
};

export function summarizeConsumeResult(result: ConsumeResult): ConsumeSummary {
  if (result.status === 'ok') {
    return { status: 'ok', pointCount: result.points.length, reason: null };
  }
  if (result.status === 'empty') {
    return { status: 'empty', pointCount: 0, reason: null };
  }
  return { status: 'refuse', pointCount: 0, reason: result.reason };
}
