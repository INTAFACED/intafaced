/**
 * The perp desk chart's nine switches, read once from the account's desk settings record with this device's choices
 * carried over, and the writes on them. The chart draws them; the settings dialog's Chart pages set them. `set` writes
 * one switch and the other eight as drawn, so a carried-over device value is kept with the account too; `reset` puts a
 * page's switches back to the chart's defaults and keeps the other pages'. The drawing settings beyond the nine
 * (`charts/chart-look.ts`) are read and set here too: `setLook` and `resetPage`.
 */
import { useMemo } from 'react';
import { useSession } from '../../../features/session/session';
import { DEFAULT_CHART_SETTINGS, readDeviceChartSettings, type ChartSettings } from '../../charts/chart-settings';
import { chartSwitchesOf, withChartSwitches } from './desk-chart-record';
import { chartLookOf, withChartLook, withoutChartLook, type ChartLook } from '../../charts/chart-look';
import { useDeskSettingsRecord, withoutOrderDefaults, type DeskSettingsValue } from './desk-settings';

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
    setLook: (patch: Parameters<typeof withChartLook>[1]) => change((value) => withChartLook(value, patch)),
    resetPage: (keys: readonly ChartSwitch[], lookKeys: readonly (keyof ChartLook)[]) =>
      change((value) => withDefaults(value, device, keys, lookKeys)),
    /**
     * Reset settings: these chart settings back to their defaults and every order default forgotten, in one write. The
     * chart's interval, indicators, comparisons and drawings are kept: the chart holds them, not the settings pages.
     */
    resetSettings: (keys: readonly ChartSwitch[], lookKeys: readonly (keyof ChartLook)[]) =>
      change((value) => withDefaults(withoutOrderDefaults(value), device, keys, lookKeys)),
    set: (key: ChartSwitch, on: boolean) => change((value) => withChartSwitches(value, { ...chartSwitchesOf(value, device), [key]: on })),
    reset: (keys: readonly ChartSwitch[]) =>
      change((value) => {
        const next = chartSwitchesOf(value, device);
        for (const key of keys) next[key] = DEFAULT_CHART_SETTINGS[key];
        return withChartSwitches(value, next);
      }),
  };
}

/** The record with these switches set to their defaults and these drawing settings forgotten; every other field kept. */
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
