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
