import { createHash } from 'node:crypto';
import { CHART_DATA_CLASS_ACTION_TYPE, type ChartDataClass, type ChartScalarKey } from './charts-owner-values-model';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

export interface ChartDataClassPayload {
  readonly symbol: string;
  readonly dataClass: ChartDataClass | null;
  readonly expectedVersion: string;
  readonly reason: string;
}

export function chartDataClassPayloadHash(body: ChartDataClassPayload): string {
  const payload = {
    actionType: CHART_DATA_CLASS_ACTION_TYPE,
    symbol: body.symbol,
    dataClass: body.dataClass,
    expectedVersion: body.expectedVersion,
    reason: body.reason,
  };
  return `sha256:${createHash('sha256').update(canonicalJson(payload)).digest('hex')}`;
}

export function chartScalarClientRequestId(key: ChartScalarKey, expectedVersion: string, value: number | null, reason: string): string {
  const digest = createHash('sha256').update(canonicalJson({ key, expectedVersion, value, reason })).digest('hex');
  return `chart-owner:${key}:v${expectedVersion}:${digest.slice(0, 24)}`;
}
