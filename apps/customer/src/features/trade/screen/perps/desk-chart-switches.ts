import { useMemo } from 'react';
import { useSession } from '../../../session';
import { DEFAULT_CHART_SETTINGS, readDeviceChartSettings, type ChartSettings } from '../../../charts';
import {
  chartSwitchesOf,
  intervalFavouritesOf,
  withChartSwitches,
  withIntervalFavourite,
  type DeskChartInterval,
} from './desk-chart-record';
import { chartLookOf, withChartLook, withoutChartLook, type ChartLook } from '../../../charts';
import { keptSettings, useDeskSettingsRecord, type DeskSettingsValue } from './desk-settings';

export type ChartSwitch = keyof ChartSettings;

export function useDeskChartSwitches() {
  const { record, change } = useDeskSettingsRecord();
  const { userId } = useSession();
  const device = useMemo(() => readDeviceChartSettings(userId), [userId]);
  const switches = chartSwitchesOf(record.status === 'ready' ? record.value : {}, device);
  const look = chartLookOf(record.status === 'ready' ? record.value : {});
  return {
    record,
    switches,
    look,
    favourites: intervalFavouritesOf(keptSettings(record)),
    setFavourite: (interval: DeskChartInterval, on: boolean) => change((value) => withIntervalFavourite(value, interval, on)),
    setLook: (patch: Parameters<typeof withChartLook>[1]) => change((value) => withChartLook(value, patch)),
    resetPage: (keys: readonly ChartSwitch[], lookKeys: readonly (keyof ChartLook)[]) =>
      change((value) => withDefaults(value, device, keys, lookKeys)),
    set: (key: ChartSwitch, on: boolean) => change((value) => withChartSwitches(value, { ...chartSwitchesOf(value, device), [key]: on })),
    reset: (keys: readonly ChartSwitch[]) =>
      change((value) => {
        const next = chartSwitchesOf(value, device);
        for (const key of keys) next[key] = DEFAULT_CHART_SETTINGS[key];
        return withChartSwitches(value, next);
      }),
  };
}

function withDefaults(
  value: DeskSettingsValue,
  device: Partial<ChartSettings>,
  keys: readonly ChartSwitch[],
  lookKeys: readonly (keyof ChartLook)[],
): DeskSettingsValue {
  const next = chartSwitchesOf(value, device);
  for (const key of keys) next[key] = DEFAULT_CHART_SETTINGS[key];
  return withoutChartLook(keys.length > 0 ? withChartSwitches(value, next) : value, lookKeys);
}
