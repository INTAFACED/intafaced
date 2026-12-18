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

export type SourceLag = {
  readonly source: AnalyticsSourceDb;
  readonly lagSeconds: number | null | undefined;
};

export type AggregateLag = {
  readonly overall: LagFreshness;
  readonly mayLabelLive: boolean;
  readonly bySource: Readonly<Record<AnalyticsSourceDb, LagFreshness>>;
  readonly worstLagSeconds: number | null;
};

export function aggregateSourceLags(lags: readonly SourceLag[]): AggregateLag {
  const bySource = {
    ledger: 'unknown' as LagFreshness,
    trade: 'unknown' as LagFreshness,
    identity: 'unknown' as LagFreshness,
  };
  let worst: number | null = null;
  for (const row of lags) {
    const f = lagFreshness(row.lagSeconds);
    bySource[row.source] = f;
    if (row.lagSeconds != null && Number.isFinite(row.lagSeconds) && row.lagSeconds >= 0) {
      worst = worst === null ? row.lagSeconds : Math.max(worst, row.lagSeconds);
    }
  }
  const values = Object.values(bySource);
  let overall: LagFreshness = 'live';
  if (values.some((v) => v === 'unknown')) overall = 'unknown';
  else if (values.some((v) => v === 'stale')) overall = 'stale';
  else if (values.some((v) => v === 'delayed')) overall = 'delayed';
  return {
    overall,
    mayLabelLive: overall === 'live',
    bySource,
    worstLagSeconds: worst,
  };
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

export function listNonMoneyMetricIds(): readonly string[] {
  return ANALYTICS_METRICS_V0.filter((m) => !m.money && m.kind !== 'amount').map((m) => m.id);
}

export function listMoneyMetricIds(): readonly string[] {
  return ANALYTICS_METRICS_V0.filter((m) => m.money || m.kind === 'amount').map((m) => m.id);
}

export function analyticsMetricCatalogSize(): number {
  return ANALYTICS_METRICS_V0.length;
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

export function countMetricsByKind(kind: 'count' | 'amount' | 'ratio'): number {
  return ANALYTICS_METRICS_V0.filter((m) => m.kind === kind).length;
}

export function listMetricIdsByKind(kind: 'count' | 'amount' | 'ratio'): readonly string[] {
  return ANALYTICS_METRICS_V0.filter((m) => m.kind === kind)
    .map((m) => m.id)
    .sort();
}

export function countMetricsUsingSource(source: AnalyticsSourceDb): number {
  return ANALYTICS_METRICS_V0.filter((m) => m.sources.includes(source)).length;
}

export function metricMoneyPartition(): { readonly money: number; readonly nonMoney: number; readonly total: number } {
  const money = listMoneyMetricIds().length;
  const nonMoney = listNonMoneyMetricIds().length;
  return { money, nonMoney, total: money + nonMoney };
}

export function isMetricCatalogEmpty(): boolean {
  return analyticsMetricCatalogSize() === 0;
}

export function listMetricIdsUsingSource(source: AnalyticsSourceDb): readonly string[] {
  return ANALYTICS_METRICS_V0.filter((m) => m.sources.includes(source))
    .map((m) => m.id)
    .sort();
}

export function hasMoneyMetrics(): boolean {
  return listMoneyMetricIds().length > 0;
}

export function multiSourceMetricCount(): number {
  return ANALYTICS_METRICS_V0.filter((m) => m.sources.length > 1).length;
}

export function metricCountBySource(): Readonly<Record<AnalyticsSourceDb, number>> {
  return {
    ledger: countMetricsUsingSource('ledger'),
    trade: countMetricsUsingSource('trade'),
    identity: countMetricsUsingSource('identity'),
  };
}

export function singleSourceMetricCount(): number {
  return ANALYTICS_METRICS_V0.filter((m) => m.sources.length === 1).length;
}

export function moneyMetricRatio(): string | null {
  const part = metricMoneyPartition();
  if (part.total === 0) return null;
  return (part.money / part.total).toFixed(4);
}

export function nonMoneyMetricRatio(): string | null {
  const part = metricMoneyPartition();
  if (part.total === 0) return null;
  return (part.nonMoney / part.total).toFixed(4);
}

export function countMoneyMetrics(): number {
  return listMoneyMetricIds().length;
}

export function hasNonMoneyMetrics(): boolean {
  return listNonMoneyMetricIds().length > 0;
}

export function moneyMetricCount(): number {
  return listMoneyMetricIds().length;
}

export function nonMoneyMetricCount(): number {
  return listNonMoneyMetricIds().length;
}

export function catalogHasMoney(): boolean {
  return hasMoneyMetrics();
}

export function catalogIsNonEmpty(): boolean {
  return !isMetricCatalogEmpty();
}

export function catalogMetricCount(): number {
  return analyticsMetricCatalogSize();
}

export function ratioMetricCount(): number {
  return countMetricsByKind('ratio');
}

export function amountMetricCount(): number {
  return countMetricsByKind('amount');
}

export function countKindMetricCount(): number {
  return countMetricsByKind('count');
}

export function hasRatioMetrics(): boolean {
  return countMetricsByKind('ratio') > 0;
}

export function hasAmountMetrics(): boolean {
  return countMetricsByKind('amount') > 0;
}

export function hasCountKindMetrics(): boolean {
  return countMetricsByKind('count') > 0;
}

export function multiSourceMetricRatio(): string | null {
  const total = analyticsMetricCatalogSize();
  if (total === 0) return null;
  return (multiSourceMetricCount() / total).toFixed(4);
}

export function ledgerSourceMetricCount(): number {
  return countMetricsUsingSource('ledger');
}

export function tradeSourceMetricCount(): number {
  return countMetricsUsingSource('trade');
}

export function identitySourceMetricCount(): number {
  return countMetricsUsingSource('identity');
}

export function singleSourceMetricRatio(): string | null {
  const total = analyticsMetricCatalogSize();
  if (total === 0) return null;
  return (singleSourceMetricCount() / total).toFixed(4);
}

export function hasLedgerSourceMetrics(): boolean {
  return countMetricsUsingSource('ledger') > 0;
}

export function hasTradeSourceMetrics(): boolean {
  return countMetricsUsingSource('trade') > 0;
}

export function hasIdentitySourceMetrics(): boolean {
  return countMetricsUsingSource('identity') > 0;
}

export function ledgerSourceShare(): string | null {
  const total = analyticsMetricCatalogSize();
  if (total === 0) return null;
  return (countMetricsUsingSource('ledger') / total).toFixed(4);
}

export function tradeSourceShare(): string | null {
  const total = analyticsMetricCatalogSize();
  if (total === 0) return null;
  return (countMetricsUsingSource('trade') / total).toFixed(4);
}

export function identitySourceShare(): string | null {
  const total = analyticsMetricCatalogSize();
  if (total === 0) return null;
  return (countMetricsUsingSource('identity') / total).toFixed(4);
}

export function allSourcesRepresented(): boolean {
  return countMetricsUsingSource('ledger') > 0 && countMetricsUsingSource('trade') > 0 && countMetricsUsingSource('identity') > 0;
}

export function representedSourceCount(): number {
  let n = 0;
  if (countMetricsUsingSource('ledger') > 0) n += 1;
  if (countMetricsUsingSource('trade') > 0) n += 1;
  if (countMetricsUsingSource('identity') > 0) n += 1;
  return n;
}

export function catalogHasAtLeast(n: number): boolean {
  if (!Number.isFinite(n) || n < 0) return false;
  return analyticsMetricCatalogSize() >= Math.floor(n);
}

export function firstMoneyMetricId(): string | null {
  const ids = listMoneyMetricIds();
  return ids[0] ?? null;
}

export function firstNonMoneyMetricId(): string | null {
  const ids = listNonMoneyMetricIds();
  return ids[0] ?? null;
}

export function moneyNonMoneyPair(): { readonly money: number; readonly nonMoney: number } {
  return { money: moneyMetricCount(), nonMoney: nonMoneyMetricCount() };
}

export function catalogMetricCountLabel(): string {
  return String(catalogMetricCount());
}

export function moneyMetricCountLabel(): string {
  return String(moneyMetricCount());
}

export function nonMoneyMetricCountLabel(): string {
  return String(nonMoneyMetricCount());
}

export function moneyMetricIdsJoined(): string {
  return listMoneyMetricIds().join(',');
}

export function nonMoneyMetricIdsJoined(): string {
  return listNonMoneyMetricIds().join(',');
}

export function ledgerMetricIdsJoined(): string {
  return listMetricIdsUsingSource('ledger').join(',');
}

export function tradeMetricIdsJoined(): string {
  return listMetricIdsUsingSource('trade').join(',');
}

export function identityMetricIdsJoined(): string {
  return listMetricIdsUsingSource('identity').join(',');
}

export function moneyMetricRatioLabel(): string {
  return moneyMetricRatio() ?? '';
}

export function nonMoneyMetricRatioLabel(): string {
  return nonMoneyMetricRatio() ?? '';
}

export function multiSourceMetricRatioLabel(): string {
  return multiSourceMetricRatio() ?? '';
}

export function singleSourceMetricRatioLabel(): string {
  return singleSourceMetricRatio() ?? '';
}

export function catalogMoneySnapshot(): {
  readonly money: number;
  readonly nonMoney: number;
  readonly total: number;
} {
  return metricMoneyPartition();
}

export function catalogMoneyCountsConsistent(): boolean {
  const s = catalogMoneySnapshot();
  return s.total === s.money + s.nonMoney;
}

export function catalogKindSnapshot(): {
  readonly count: number;
  readonly amount: number;
  readonly ratio: number;
  readonly total: number;
} {
  return {
    count: countKindMetricCount(),
    amount: amountMetricCount(),
    ratio: ratioMetricCount(),
    total: analyticsMetricCatalogSize(),
  };
}

export function catalogKindCountsConsistent(): boolean {
  const s = catalogKindSnapshot();
  return s.total === s.count + s.amount + s.ratio;
}

export function analyticsCatalogBoardCard(): {
  readonly total: number;
  readonly money: number;
  readonly nonMoney: number;
  readonly multiSource: number;
  readonly singleSource: number;
  readonly nonEmpty: boolean;
  readonly moneyRatio: string | null;
  readonly sourcesRepresented: number;
} {
  return {
    total: analyticsMetricCatalogSize(),
    money: moneyMetricCount(),
    nonMoney: nonMoneyMetricCount(),
    multiSource: multiSourceMetricCount(),
    singleSource: singleSourceMetricCount(),
    nonEmpty: catalogIsNonEmpty(),
    moneyRatio: moneyMetricRatio(),
    sourcesRepresented: representedSourceCount(),
  };
}

export function analyticsCatalogBoardNonEmpty(): boolean {
  return analyticsCatalogBoardCard().nonEmpty;
}

export function analyticsMoneyBoard(): { readonly money: number; readonly nonMoney: number; readonly total: number } {
  return catalogMoneySnapshot();
}

export function analyticsKindBoard(): {
  readonly count: number;
  readonly amount: number;
  readonly ratio: number;
  readonly total: number;
} {
  return catalogKindSnapshot();
}

export function searchMetricIds(needle: string): readonly string[] {
  const n = needle.trim();
  if (!n) return [];
  return ANALYTICS_METRICS_V0.map((m) => m.id)
    .filter((id) => id.includes(n))
    .sort();
}

export function filterMetricIdsByKind(kind: 'count' | 'amount' | 'ratio'): readonly string[] {
  return listMetricIdsByKind(kind);
}

export function metricSearchHasHits(needle: string): boolean {
  return searchMetricIds(needle).length > 0;
}

export function metricSearchHitCount(needle: string): number {
  return searchMetricIds(needle).length;
}

export function requireAnalyticsPageLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new Error('ops-analytics page limit is unset — pass limit (never invent all.length)');
  }
  return Math.max(0, Math.floor(limit));
}

export function pageMetricIds(options: { offset?: number; limit: number }): readonly string[] {
  const all = ANALYTICS_METRICS_V0.map((m) => m.id).sort();
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = requireAnalyticsPageLimit(options.limit);
  return all.slice(offset, offset + limit);
}

export function pageMoneyMetricIds(options: { offset?: number; limit: number }): readonly string[] {
  const all = listMoneyMetricIds();
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = requireAnalyticsPageLimit(options.limit);
  return all.slice(offset, offset + limit);
}

export function metricCatalogPageCount(pageSize: number): number {
  if (!Number.isFinite(pageSize) || pageSize < 1) return 0;
  const n = analyticsMetricCatalogSize();
  if (n === 0) return 0;
  return Math.ceil(n / Math.floor(pageSize));
}

export function reverseMetricIds(): readonly string[] {
  return [...ANALYTICS_METRICS_V0.map((m) => m.id).sort()].reverse();
}

export function moneyMetricIdsOnly(): readonly string[] {
  return listMoneyMetricIds();
}

export function metricIdsOnlyInKind(kind: 'count' | 'amount' | 'ratio', excludeKind: 'count' | 'amount' | 'ratio'): readonly string[] {
  const exclude = new Set(listMetricIdsByKind(excludeKind));
  return listMetricIdsByKind(kind).filter((id) => !exclude.has(id));
}

export function moneyMinusNonMoneyCount(): number {
  return moneyMetricCount() - nonMoneyMetricCount();
}

export function multiEqualsSingleSourceCount(): boolean {
  return multiSourceMetricCount() === singleSourceMetricCount();
}

export function safePageMetricIds(offset: number, limit: number): readonly string[] {
  if (!Number.isFinite(offset) || !Number.isFinite(limit)) return [];
  const all = ANALYTICS_METRICS_V0.map((m) => m.id).sort();
  const o = Math.max(0, Math.min(all.length, Math.floor(offset)));
  const l = Math.max(0, Math.min(all.length - o, Math.floor(limit)));
  return all.slice(o, o + l);
}

export function clampMetricPageIndex(pageIndex: number, pageSize: number): number {
  const pages = metricCatalogPageCount(pageSize);
  if (pages === 0) return 0;
  if (!Number.isFinite(pageIndex)) return 0;
  return Math.max(0, Math.min(pages - 1, Math.floor(pageIndex)));
}

export function metricIdsAtPage(pageIndex: number, pageSize: number): readonly string[] {
  if (!Number.isFinite(pageSize) || pageSize < 1) return [];
  const idx = clampMetricPageIndex(pageIndex, pageSize);
  const size = Math.floor(pageSize);
  return safePageMetricIds(idx * size, size);
}

export function isValidMetricPage(pageIndex: number, pageSize: number): boolean {
  const pages = metricCatalogPageCount(pageSize);
  if (pages === 0) return false;
  if (!Number.isFinite(pageIndex)) return false;
  const i = Math.floor(pageIndex);
  return i >= 0 && i < pages;
}

export function metricsExportLines(): readonly string[] {
  return ANALYTICS_METRICS_V0.map((m) => `${m.id},${m.kind},${m.money ? 'money' : 'non_money'}`).sort();
}

export function metricsExportHeader(): string {
  return 'id,kind,money';
}

export function metricsExportText(): string {
  return [metricsExportHeader(), ...metricsExportLines()].join('\n');
}

export function metricsExportLineCount(): number {
  return 1 + analyticsMetricCatalogSize();
}

export function parseMetricsExportLine(line: string): { readonly id: string; readonly kind: string; readonly money: boolean } | null {
  const t = line.trim();
  if (!t || t === metricsExportHeader()) return null;
  const parts = t.split(',');
  if (parts.length !== 3) return null;
  const id = parts[0]!.trim();
  const kind = parts[1]!.trim();
  const moneyFlag = parts[2]!.trim();
  if (!id) return null;
  if (kind !== 'count' && kind !== 'amount' && kind !== 'ratio') return null;
  if (moneyFlag !== 'money' && moneyFlag !== 'non_money') return null;
  return { id, kind, money: moneyFlag === 'money' };
}

export function countMetricsExportDataLines(text: string): number {
  return text
    .split('\n')
    .map((l) => parseMetricsExportLine(l))
    .filter((r) => r !== null).length;
}

export function metricsExportHasHeader(text: string): boolean {
  const first = text.split('\n')[0]?.trim() ?? '';
  return first === metricsExportHeader();
}

export function metricsExportRoundTripOk(): boolean {
  return metricsExportLineCount() === 1 + countMetricsExportDataLines(metricsExportText());
}

export function analyticsStatusLine(): string {
  const c = analyticsCatalogBoardCard();
  return `total=${c.total} money=${c.money} nonMoney=${c.nonMoney}`;
}

export function analyticsStatusLineIsEmpty(): boolean {
  return analyticsStatusLine().startsWith('total=0');
}

export function analyticsStatusLineDetailed(): string {
  const c = analyticsCatalogBoardCard();
  return `total=${c.total} money=${c.money} nonMoney=${c.nonMoney} multi=${c.multiSource} single=${c.singleSource} sources=${c.sourcesRepresented}`;
}

export function analyticsStatusLineTokenCount(): number {
  return analyticsStatusLineDetailed().split(/\s+/).filter(Boolean).length;
}

export function parseAnalyticsStatusLine(
  line: string,
): { readonly total: number; readonly money: number; readonly nonMoney: number } | null {
  const m = line.trim().match(/^total=(\d+) money=(\d+) nonMoney=(\d+)$/);
  if (!m) return null;
  return { total: Number(m[1]), money: Number(m[2]), nonMoney: Number(m[3]) };
}

export function analyticsStatusLineMatches(): boolean {
  const p = parseAnalyticsStatusLine(analyticsStatusLine());
  if (!p) return false;
  const c = analyticsCatalogBoardCard();
  return p.total === c.total && p.money === c.money && p.nonMoney === c.nonMoney;
}

export function parseAnalyticsStatusLineDetailed(line: string): {
  readonly total: number;
  readonly money: number;
  readonly nonMoney: number;
  readonly multi: number;
  readonly single: number;
  readonly sources: number;
} | null {
  const m = line.trim().match(/^total=(\d+) money=(\d+) nonMoney=(\d+) multi=(\d+) single=(\d+) sources=(\d+)$/);
  if (!m) return null;
  return {
    total: Number(m[1]),
    money: Number(m[2]),
    nonMoney: Number(m[3]),
    multi: Number(m[4]),
    single: Number(m[5]),
    sources: Number(m[6]),
  };
}

export function analyticsStatusLineConsistent(line: string): boolean {
  const p = parseAnalyticsStatusLine(line);
  if (!p) return false;
  return p.total === p.money + p.nonMoney;
}

export function catalogSizeInRange(min: number, max: number): boolean {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return false;
  const n = analyticsMetricCatalogSize();
  return n >= min && n <= max;
}

export function moneyMetricCountAtLeast(n: number): boolean {
  if (!Number.isFinite(n)) return false;
  return moneyMetricCount() >= n;
}

export function clampMetricPageSize(pageSize: number): number {
  if (!Number.isFinite(pageSize)) return 1;
  const total = Math.max(1, analyticsMetricCatalogSize());
  return Math.max(1, Math.min(total, Math.floor(pageSize)));
}

export function multiSourceCountAtMost(n: number): boolean {
  if (!Number.isFinite(n)) return false;
  return multiSourceMetricCount() <= n;
}
