import { ANALYTICS_METRICS_V0, analyticsMetricCatalogSize, listMoneyMetricIds, listNonMoneyMetricIds } from './ops-analytics.js';

export const ANALYTICS_METRIC_KINDS = ['count', 'amount', 'ratio'] as const;

export function analyticsMetricCatalogBoardCard(): {
  readonly metrics: number;
  readonly money: number;
  readonly nonMoney: number;
  readonly kinds: number;
} {
  return {
    metrics: analyticsMetricCatalogSize(),
    money: listMoneyMetricIds().length,
    nonMoney: listNonMoneyMetricIds().length,
    kinds: ANALYTICS_METRIC_KINDS.length,
  };
}

export function analyticsMetricCatalogStatusLine(): string {
  const c = analyticsMetricCatalogBoardCard();
  return `metrics=${c.metrics} money=${c.money} non_money=${c.nonMoney} kinds=${c.kinds}`;
}

export function parseAnalyticsMetricCatalogStatusLine(line: string): {
  readonly metrics: number;
  readonly money: number;
  readonly nonMoney: number;
  readonly kinds: number;
} | null {
  const m = line.trim().match(/^metrics=(\d+) money=(\d+) non_money=(\d+) kinds=(\d+)$/);
  if (!m) return null;
  return {
    metrics: Number(m[1]),
    money: Number(m[2]),
    nonMoney: Number(m[3]),
    kinds: Number(m[4]),
  };
}

export function analyticsMetricCatalogStatusLineMatches(): boolean {
  const p = parseAnalyticsMetricCatalogStatusLine(analyticsMetricCatalogStatusLine());
  if (!p) return false;
  const c = analyticsMetricCatalogBoardCard();
  return p.metrics === c.metrics && p.money === c.money && p.nonMoney === c.nonMoney && p.kinds === c.kinds;
}

export function analyticsMetricCatalogStatusLineConsistent(line: string): boolean {
  const p = parseAnalyticsMetricCatalogStatusLine(line);
  if (!p) return false;
  return p.metrics === p.money + p.nonMoney && p.kinds === 3;
}

export function analyticsMetricCatalogExportHeader(): string {
  return 'id,kind,money';
}

function analyticsMetricCatalogExportLines(): readonly string[] {
  return ANALYTICS_METRICS_V0.map((m) => `${m.id},${m.kind},${m.money ? 1 : 0}`);
}

export function analyticsMetricCatalogExportText(): string {
  return [analyticsMetricCatalogExportHeader(), ...analyticsMetricCatalogExportLines()].join('\n');
}

export function isDeclaredAnalyticsMetric(id: string): boolean {
  return ANALYTICS_METRICS_V0.some((m) => m.id === id);
}

export function moneyMetricsRefuseNumber(): boolean {
  return listMoneyMetricIds().length > 0;
}
