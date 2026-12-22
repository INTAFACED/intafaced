import { z } from 'zod';

export const ANALYTICS_SOURCE_DBS = ['ledger', 'trade', 'identity'] as const;
export type AnalyticsSourceDb = (typeof ANALYTICS_SOURCE_DBS)[number];

export const ANALYTICS_LAG_SLO_SECONDS = {
  liveMaxLagSeconds: 60,
  warnLagSeconds: 30,
} as const;

export type LagFreshness = 'live' | 'delayed' | 'stale' | 'unknown';

export function lagFreshness(lagSeconds: number | null | undefined): LagFreshness {
  if (lagSeconds === null || lagSeconds === undefined || !Number.isFinite(lagSeconds) || lagSeconds < 0) {
    return 'unknown';
  }
  if (lagSeconds <= ANALYTICS_LAG_SLO_SECONDS.warnLagSeconds) return 'live';
  if (lagSeconds <= ANALYTICS_LAG_SLO_SECONDS.liveMaxLagSeconds) return 'delayed';
  return 'stale';
}

export function mayLabelLive(lagSeconds: number | null | undefined): boolean {
  return lagFreshness(lagSeconds) === 'live';
}

export const analyticsAmountString = z
  .string({ error: (issue) => (issue.input === undefined ? undefined : 'JS number refused — amounts are decimal strings') })
  .regex(/^-?\d+(\.\d{1,18})?$/, 'analytics amounts are decimal strings (max 18dp)');

export const analyticsMetricKind = z.enum(['count', 'amount', 'ratio']);

export const analyticsMetricDefSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  kind: analyticsMetricKind,
  sources: z.array(z.enum(ANALYTICS_SOURCE_DBS)).min(1),
  factHint: z.string().min(8).max(2000),
  money: z.boolean(),
});

export type AnalyticsMetricDef = z.infer<typeof analyticsMetricDefSchema>;

export const ANALYTICS_METRICS_V0: readonly AnalyticsMetricDef[] = [
  {
    id: 'ledger.postings.count',
    title: 'Ledger postings (count)',
    kind: 'count',
    sources: ['ledger'],
    factHint: 'Count of posted journal lines in ledger OLTP / replica — never invent.',
    money: false,
  },
  {
    id: 'ledger.volume.notional',
    title: 'Ledger notional volume',
    kind: 'amount',
    sources: ['ledger'],
    factHint: 'Sum of absolute posted amounts as decimal strings from ledger facts.',
    money: true,
  },
  {
    id: 'trade.fills.count',
    title: 'Trade fills (count)',
    kind: 'count',
    sources: ['trade'],
    factHint: 'Count of settled fills in trade service facts.',
    money: false,
  },
] as const;

export function metricById(id: string): AnalyticsMetricDef | undefined {
  return ANALYTICS_METRICS_V0.find((m) => m.id === id);
}

export function assertMetricPoint(metricId: string, value: string | number): { ok: true } | { ok: false; reason: string } {
  const def = metricById(metricId);
  if (!def) return { ok: false, reason: `unknown metric ${metricId}` };
  if (def.money || def.kind === 'amount') {
    if (typeof value === 'number') {
      return { ok: false, reason: 'money metrics refuse JS number — use decimal string' };
    }
    const parsed = analyticsAmountString.safeParse(value);
    if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? 'invalid amount' };
  } else if (def.kind === 'count') {
    if (typeof value === 'number') {
      if (!Number.isInteger(value) || value < 0) return { ok: false, reason: 'count must be non-negative integer' };
    } else if (!/^\d+$/.test(value)) {
      return { ok: false, reason: 'count must be non-negative integer string' };
    }
  }
  return { ok: true };
}

export function hasAnalyticsMetric(metricId: string): boolean {
  const id = metricId.trim();
  if (!id) return false;
  return metricById(id) != null;
}
