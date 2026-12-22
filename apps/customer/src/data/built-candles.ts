import { nextOpen, openOf, type ChartInterval } from '../shared/chart-intervals';
import { formatAmount, parseAmount } from '../shared/money';
import type { OhlcvRow } from './derive';
import type { Candle } from './types';

const higher = (a: string, b: string) => (parseAmount(b) > parseAmount(a) ? b : a);
const lower = (a: string, b: string) => (parseAmount(b) < parseAmount(a) ? b : a);

function builtRows(rows: readonly OhlcvRow[], interval: ChartInterval): OhlcvRow[] {
  const built: OhlcvRow[] = [];
  for (const [t, o, h, l, c, v] of rows) {
    const open = openOf(interval, t);
    const last = built[built.length - 1];
    if (last?.[0] !== open) built.push([open, o, h, l, c, v]);
    else
      built[built.length - 1] = [
        open,
        last[1],
        higher(last[2], h),
        lower(last[3], l),
        c,
        formatAmount(parseAmount(last[5]) + parseAmount(v)),
      ];
  }
  const startsPartWay = built.length > 1 && rows[0]?.[0] !== built[0]?.[0];
  return startsPartWay ? built.slice(1) : built;
}

export function builtBars(rows: readonly OhlcvRow[], interval: ChartInterval, nowMs: number): Candle[] {
  const bars: Candle[] = [];
  const quietUntil = (end: number) => {
    for (let last = bars[bars.length - 1]; last && nextOpen(interval, last.t) < end; last = bars[bars.length - 1])
      bars.push({ t: nextOpen(interval, last.t), o: last.c, h: last.c, l: last.c, c: last.c, v: '0', filled: true });
  };
  for (const [t, o, h, l, c, v] of builtRows(rows, interval)) {
    quietUntil(t);
    bars.push({ t, o, h, l, c, v, filled: false });
  }
  quietUntil(openOf(interval, nowMs) + 1);
  return bars;
}
