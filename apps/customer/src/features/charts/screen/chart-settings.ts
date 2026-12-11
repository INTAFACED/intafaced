export interface ChartSettings {
  showName: boolean;
  showTime: boolean;
  showChange: boolean;
  priceScale: boolean;
  timeScale: boolean;
  logScale: boolean;
  gridLines: boolean;
  orderButton: boolean;
  alertLevels: boolean;
}

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  showName: true,
  showTime: true,
  showChange: true,
  priceScale: true,
  timeScale: true,
  logScale: false,
  gridLines: true,
  orderButton: true,
  alertLevels: true,
};

export const CHART_SETTING_KEYS = Object.keys(DEFAULT_CHART_SETTINGS) as readonly (keyof ChartSettings)[];

export function readChartSettings(value: unknown): ChartSettings {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const out: Record<string, boolean> = { ...DEFAULT_CHART_SETTINGS };
  for (const key of CHART_SETTING_KEYS) {
    const v = stored[key];
    if (typeof v === 'boolean') out[key] = v;
  }
  return out as unknown as ChartSettings;
}

export const isStoredChartSettings = (value: unknown): value is ChartSettings => typeof value === 'object' && value !== null;

export const chartSettingsKey = (userId: string | null): string => `charts-chart-settings:${userId ?? 'guest'}`;

export function readDeviceChartSettings(userId: string | null): Partial<ChartSettings> {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(chartSettingsKey(userId)) ?? 'null');
  } catch {
    return {};
  }
  if (typeof stored !== 'object' || stored === null) return {};
  const out: Partial<Record<keyof ChartSettings, boolean>> = {};
  for (const key of CHART_SETTING_KEYS) {
    const v = (stored as Record<string, unknown>)[key];
    if (typeof v === 'boolean') out[key] = v;
  }
  return out;
}
