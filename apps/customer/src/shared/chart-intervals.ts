export const CHART_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export const MORE_INTERVALS = ['3m', '30m', '2h', '6h', '12h', '1w'] as const;
export type ListedInterval = (typeof CHART_INTERVALS)[number] | (typeof MORE_INTERVALS)[number];
export type ChartInterval = ListedInterval | `${number}m` | `${number}h` | `${number}d` | `${number}w` | `${number}M`;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const UNIT_MS = { m: 60_000, h: HOUR_MS, d: DAY_MS, w: 7 * DAY_MS, M: 30 * DAY_MS } as const;
type Unit = keyof typeof UNIT_MS;
const UNIT_WORDS: Readonly<Record<string, Unit>> = {
  '': 'm',
  min: 'm',
  H: 'h',
  D: 'd',
  W: 'w',
  mo: 'M',
  m: 'm',
  h: 'h',
  d: 'd',
  w: 'w',
  M: 'M',
};
const MONTHS: readonly number[] = [1, 2, 3, 4, 6, 12];
const LONGEST = { minutes: 240, days: 90, weeks: 52 } as const;
// External: the candle intervals the venue publishes itself (its candleSnapshot page, read 22 Dec 2026), less the ones it opens at
// times of its own: every other interval is built from the longest of these that divides it.
const PUBLISHED = ['1w', '1d', '12h', '4h', '2h', '1h', '30m', '15m', '5m', '3m', '1m'] as const;

const partsOf = (interval: ChartInterval): { count: number; unit: Unit } => ({
  count: Number.parseInt(interval, 10),
  unit: interval.slice(-1) as Unit,
});

export function intervalMs(interval: ChartInterval): number {
  const { count, unit } = partsOf(interval);
  return count * UNIT_MS[unit];
}

function named(count: number, unit: Unit): ChartInterval | null {
  if (count < 1) return null;
  if (unit === 'M') return MONTHS.includes(count) ? `${count}M` : null;
  const ms = count * UNIT_MS[unit];
  if (ms % UNIT_MS.w === 0) return ms / UNIT_MS.w <= LONGEST.weeks ? `${ms / UNIT_MS.w}w` : null;
  if (ms % DAY_MS === 0) return ms / DAY_MS <= LONGEST.days ? `${ms / DAY_MS}d` : null;
  if (ms > DAY_MS) return null;
  if (ms % HOUR_MS === 0) return `${ms / HOUR_MS}h`;
  return ms / UNIT_MS.m <= LONGEST.minutes ? `${ms / UNIT_MS.m}m` : null;
}

export function intervalFrom(typed: string): ChartInterval | null {
  const [, count = '', word = ''] = /^(\d{1,4})\s*([a-zA-Z]*)$/.exec(typed.trim()) ?? [];
  const unit = Object.hasOwn(UNIT_WORDS, word) ? UNIT_WORDS[word] : undefined;
  return count === '' || unit === undefined ? null : named(Number(count), unit);
}

export const isChartInterval = (value: unknown): value is ChartInterval => typeof value === 'string' && intervalFrom(value) === value;

export function baseOf(interval: ChartInterval): (typeof PUBLISHED)[number] {
  if (interval.endsWith('M')) return '1d';
  const ms = intervalMs(interval);
  return PUBLISHED.find((one) => ms % intervalMs(one) === 0) ?? '1m';
}
export const isBuilt = (interval: ChartInterval): boolean => baseOf(interval) !== interval;

const DEEPEST_READ = 720;
export const baseDepth = (interval: ChartInterval, bars: number): number =>
  isBuilt(interval) ? Math.min(DEEPEST_READ, Math.ceil((bars * intervalMs(interval)) / intervalMs(baseOf(interval)))) : bars;

export function openOf(interval: ChartInterval, at: number): number {
  const { count, unit } = partsOf(interval);
  if (unit === 'M') {
    const day = new Date(at);
    const months = day.getUTCFullYear() * 12 + day.getUTCMonth();
    const first = months - (months % count);
    return Date.UTC(Math.floor(first / 12), first % 12);
  }
  const ms = count * UNIT_MS[unit];
  const from = ms < DAY_MS ? Math.floor(at / DAY_MS) * DAY_MS : 0;
  return from + Math.floor((at - from) / ms) * ms;
}

export function nextOpen(interval: ChartInterval, open: number): number {
  const { count, unit } = partsOf(interval);
  if (unit === 'M') {
    const first = new Date(open);
    return Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + count);
  }
  const ms = count * UNIT_MS[unit];
  return ms < DAY_MS ? Math.min(open + ms, (Math.floor(open / DAY_MS) + 1) * DAY_MS) : open + ms;
}

export const isListed = (interval: ChartInterval): interval is ListedInterval =>
  ([...CHART_INTERVALS, ...MORE_INTERVALS] as readonly string[]).includes(interval);

export const withInterval = (listed: readonly ListedInterval[], shown: ChartInterval): readonly ChartInterval[] =>
  isListed(shown) ? listed : [...listed, shown].sort((a, b) => intervalMs(a) - intervalMs(b));

export const intervalLabel = (interval: ChartInterval): string => (/[dw]$/.test(interval) ? interval.toUpperCase() : interval);
