import { ANALYTICS_METRICS_V0, assertMetricPoint } from './ops-analytics.js';

export type CubeFactRow = {
  readonly metricId: string;
  readonly value: string;
  readonly dim?: string;
};

export type CubeViewDef = {
  readonly metricId: string;
  readonly money: boolean;
};

export const CUBE_VIEWS_V0: readonly CubeViewDef[] = ANALYTICS_METRICS_V0.map((m) => ({
  metricId: m.id,
  money: m.money || m.kind === 'amount',
}));

export function cubeViewByMetric(metricId: string): CubeViewDef | undefined {
  return CUBE_VIEWS_V0.find((v) => v.metricId === metricId);
}

export type CubePoint = {
  readonly metricId: string;
  readonly value: string;
  readonly dim: string | null;
};

export type CubeResult =
  { readonly status: 'ok'; readonly points: readonly CubePoint[] } | { readonly status: 'refuse'; readonly reason: string };

export function filterCubeFactsByDim(
  facts: readonly CubeFactRow[],
  dims: ReadonlySet<string> | readonly string[] | undefined,
): readonly CubeFactRow[] {
  if (!dims) return facts;
  const set = dims instanceof Set ? dims : new Set(dims);
  if (set.size === 0) return facts;
  return facts.filter((f) => f.dim != null && set.has(f.dim));
}

export function evaluateCubeFixtures(facts: readonly CubeFactRow[]): CubeResult {
  const points: CubePoint[] = [];
  for (const row of facts) {
    const check = assertMetricPoint(row.metricId, row.value);
    if (!check.ok) {
      return { status: 'refuse', reason: `${row.metricId}: ${check.reason}` };
    }
    if (!cubeViewByMetric(row.metricId)) {
      return { status: 'refuse', reason: `no cube view for ${row.metricId}` };
    }
    points.push({
      metricId: row.metricId,
      value: row.value,
      dim: row.dim ?? null,
    });
  }
  return { status: 'ok', points };
}

export function sumCountFixtures(facts: readonly CubeFactRow[], metricId: string): CubeResult {
  const def = ANALYTICS_METRICS_V0.find((m) => m.id === metricId);
  if (!def) return { status: 'refuse', reason: `unknown metric ${metricId}` };
  if (def.money || def.kind === 'amount') {
    return { status: 'refuse', reason: 'money metrics must not use integer sum helper' };
  }
  let total = 0n;
  let seen = 0;
  for (const row of facts) {
    if (row.metricId !== metricId) continue;
    const check = assertMetricPoint(metricId, row.value);
    if (!check.ok) return { status: 'refuse', reason: check.reason };
    total += BigInt(row.value);
    seen += 1;
  }
  if (seen === 0) {
    return { status: 'ok', points: [{ metricId, value: '0', dim: null }] };
  }
  return { status: 'ok', points: [{ metricId, value: total.toString(), dim: null }] };
}

export function listPresentDims(facts: readonly CubeFactRow[]): readonly string[] {
  const set = new Set<string>();
  for (const row of facts) {
    if (row.dim != null && row.dim !== '') set.add(row.dim);
  }
  return [...set].sort();
}
