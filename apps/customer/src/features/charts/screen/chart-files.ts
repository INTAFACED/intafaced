import type { Candle } from '../../../data/types';
import { pairOf } from '../../trade';
import type { ChartInterval } from '../../trade';
import type { ChartStyle } from './chart-style';

const FORMULA_START = /^(?:[=+@\t\r]|-(?!\d))/;
function cell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function barsCsv(bars: readonly Candle[], symbol: string, interval: ChartInterval, viewerZone: string): string {
  const head = `# ${symbol} ${interval} bars; times are UTC; viewer time zone ${viewerZone}; filled = a quiet interval repeating the previous close`;
  const rows = bars.map((b) => [new Date(b.t).toISOString(), b.o, b.h, b.l, b.c, b.v, b.filled ? 'yes' : 'no'].map(cell).join(','));
  return [head, 'time_utc,open,high,low,close,volume,filled', ...rows].join('\n');
}

export function visibleBars(
  bars: readonly Candle[],
  range: { from: number; to: number } | null,
  numberOf: (bar: Candle) => number | null,
): readonly Candle[] {
  if (!range) return bars;
  const from = Math.round(range.from);
  const to = Math.round(range.to);
  return bars.filter((bar) => {
    const at = numberOf(bar);
    return at !== null && at >= from && at <= to;
  });
}

export function chartLink(origin: string, symbol: string, interval: ChartInterval, style: ChartStyle): string {
  const query = new URLSearchParams({ interval, style });
  return `${origin}/charts/${encodeURIComponent(pairOf(symbol))}?${query.toString()}`;
}

export const fileStem = (symbol: string, interval: ChartInterval): string => `chart-${pairOf(symbol)}-${interval}`;
