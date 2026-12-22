import { CHART_INTERVALS, MORE_INTERVALS, type ListedInterval } from '../../../../shared/chart-intervals';

type ChartMode = 'candles' | 'line';
export interface ChartSetting {
  interval: ListedInterval;
  mode: ChartMode;
}

export const CHART_SETTING_KEY = 'trade-desk-chart';
export const CHART_SETTING_DEFAULT: ChartSetting = { interval: '15m', mode: 'candles' };

export const isChartInterval = (value: unknown): value is ListedInterval =>
  typeof value === 'string' && ([...CHART_INTERVALS, ...MORE_INTERVALS] as readonly string[]).includes(value);

export const isChartSetting = (value: unknown): value is ChartSetting =>
  typeof value === 'object' &&
  value !== null &&
  isChartInterval((value as Partial<ChartSetting>).interval) &&
  ((value as Partial<ChartSetting>).mode === 'candles' || (value as Partial<ChartSetting>).mode === 'line');

export function currentChartInterval(): ListedInterval {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CHART_SETTING_KEY) ?? 'null');
    return isChartSetting(stored) ? stored.interval : CHART_SETTING_DEFAULT.interval;
  } catch {
    return CHART_SETTING_DEFAULT.interval;
  }
}

export function storeChartInterval(interval: ListedInterval): void {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CHART_SETTING_KEY) ?? 'null');
    const current = isChartSetting(stored) ? stored : CHART_SETTING_DEFAULT;
    localStorage.setItem(CHART_SETTING_KEY, JSON.stringify({ ...current, interval }));
  } catch {}
}
