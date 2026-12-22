import { useMemo } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useSession } from '../../../session';
import { DEFAULT_CHART_SETTINGS, readDeviceChartSettings, type ChartSettings } from '../../../charts';
import {
  chartSwitchesOf,
  intervalFavouritesOf,
  withChartSwitches,
  withIntervalFavourite,
  type DeskChartInterval,
} from './desk-chart-record';
import { chartLookOf, DESKTOP_CHART_LOOK, withChartLook, withoutChartLook, type ChartLook } from '../../../charts';
import { keptSettings, useDeskSettingsRecord, type DeskSettingsValue } from './desk-settings';

export type ChartSwitch = keyof ChartSettings;

export function useDeskChartSwitches() {
  const { record, change, chartDefaults = DEFAULT_CHART_SETTINGS } = useDeskSettingsRecord();
  const { userId } = useSession();
  const held = keptSettings(record);
  const device = useMemo(() => readDeviceChartSettings(userId), [userId]);
  const fallback = { gridLines: held.chart?.gridMode === undefined ? chartDefaults.gridLines : true, ...device };
  const switches = chartSwitchesOf(held, fallback);
  const desktop = useAppProduct() === 'desktop';
  const look = chartLookOf(held, desktop ? DESKTOP_CHART_LOOK : undefined);
  return {
    record,
    switches,
    look,
    favourites: intervalFavouritesOf(keptSettings(record)),
    setFavourite: (interval: DeskChartInterval, on: boolean) => change((value) => withIntervalFavourite(value, interval, on)),
    setLook: (patch: Parameters<typeof withChartLook>[1]) => change((value) => withChartLook(value, patch)),
    resetPage: (keys: readonly ChartSwitch[], lookKeys: readonly (keyof ChartLook)[]) =>
      change((value) => withDefaults(value, fallback, chartDefaults, keys, lookKeys)),
    set: (key: ChartSwitch, on: boolean) => change((value) => withChartSwitches(value, { ...chartSwitchesOf(value, fallback), [key]: on })),
    reset: (keys: readonly ChartSwitch[]) =>
      change((value) => {
        const next = chartSwitchesOf(value, fallback);
        for (const key of keys) next[key] = chartDefaults[key];
        return withChartSwitches(value, next);
      }),
  };
}

function withDefaults(
  value: DeskSettingsValue,
  device: Partial<ChartSettings>,
  defaults: ChartSettings,
  keys: readonly ChartSwitch[],
  lookKeys: readonly (keyof ChartLook)[],
): DeskSettingsValue {
  const next = chartSwitchesOf(value, device);
  for (const key of keys) next[key] = defaults[key];
  return withoutChartLook(keys.length > 0 ? withChartSwitches(value, next) : value, lookKeys);
}
