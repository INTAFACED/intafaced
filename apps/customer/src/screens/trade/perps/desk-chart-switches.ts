/**
 * The perp desk chart's nine switches, read once from the account's desk settings record with this device's choices
 * carried over, and the writes on them. The chart draws them; the settings dialog's Chart pages set them. `set` writes
 * one switch and the other eight as drawn, so a carried-over device value is kept with the account too; `reset` puts a
 * page's switches back to the chart's defaults and keeps the other pages'.
 */
import { useMemo } from 'react';
import { useSession } from '../../../features/session/session';
import { DEFAULT_CHART_SETTINGS, readDeviceChartSettings, type ChartSettings } from '../../charts/chart-settings';
import { chartSwitchesOf, withChartSwitches } from './desk-chart-record';
import { useDeskSettingsRecord } from './desk-settings';

export type ChartSwitch = keyof ChartSettings;

export function useDeskChartSwitches() {
  const { record, change } = useDeskSettingsRecord();
  const { userId } = useSession();
  const device = useMemo(() => readDeviceChartSettings(userId), [userId]);
  const switches = chartSwitchesOf(record.status === 'ready' ? record.value : {}, device);
  return {
    record,
    switches,
    set: (key: ChartSwitch, on: boolean) => change((value) => withChartSwitches(value, { ...chartSwitchesOf(value, device), [key]: on })),
    reset: (keys: readonly ChartSwitch[]) =>
      change((value) => {
        const next = chartSwitchesOf(value, device);
        for (const key of keys) next[key] = DEFAULT_CHART_SETTINGS[key];
        return withChartSwitches(value, next);
      }),
  };
}
