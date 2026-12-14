import type { PayMetricWindow } from '@intafaced/contracts';
import { MetricsError } from './errors.js';

export interface DayRange {
  readonly from: string;
  readonly to: string;
}

const DAY_MS = 86_400_000;
const MAX_WINDOW_DAYS = 366;

const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
const parseDay = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);
const addDays = (day: string, n: number): string => dayOf(new Date(parseDay(day) + n * DAY_MS));

export function resolveWindow(window: PayMetricWindow, now: Date): DayRange {
  if (window.kind === 'preset') {
    const today = dayOf(now);
    const back = window.preset === 'today' ? 0 : window.preset === 'rolling_7d' ? 6 : 29;
    return { from: addDays(today, -back), to: addDays(today, 1) };
  }
  return resolveRange(window.from, window.to);
}

export function resolveRange(from: string, to: string): DayRange {
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new MetricsError('pay.metrics_window_invalid');
  if (a % DAY_MS !== 0 || b % DAY_MS !== 0) throw new MetricsError('pay.metrics_window_unaligned');
  if (b <= a) throw new MetricsError('pay.metrics_window_invalid');
  if ((b - a) / DAY_MS > MAX_WINDOW_DAYS) throw new MetricsError('pay.metrics_window_too_wide');
  return { from: dayOf(new Date(a)), to: dayOf(new Date(b)) };
}
