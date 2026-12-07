// Issue 13043 (J-charts-desk-08 #3 on the desk): a chart's interval, crosshair and dates in view follow the other charts of
// its link group, each part once switched on; a chart outside the group, or with the part off, neither leads nor follows.
import { describe, expect, it } from 'vitest';
import { DESK_PERP_PRESETS, type DeskLinkContext, type DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { chartFollowers, chartSyncOf, joinColour, withChartSync, withChartView } from './layouts';
import { syncFollowers, type SyncedChart } from '../../../shared/chart-sync';

const desk: DeskLinkContext = { symbol: 'BTC-PERP', venue: 'venue', kind: 'perpetual' };
const two = DESK_PERP_PRESETS['two-charts'];
const colourOf = (layout: DeskWorkspaceV2, id: string) => layout.links?.members[id];
const panel = (layout: DeskWorkspaceV2, id: string) => layout.panels.find((one) => one.id === id)!;
/** Two charts with the second joined to the first one's link group. */
const joined = () => joinColour(two, 'chart-2', colourOf(two, 'chart')!, desk).desk;

describe('desk chart sync', () => {
  it('starts with every part off, and the two charts in different link groups', () => {
    expect(chartSyncOf(panel(two, 'chart'))).toEqual({ interval: false, crosshair: false, range: false });
    expect(colourOf(two, 'chart')).not.toBe(colourOf(two, 'chart-2'));
  });

  it('switches a part on for the whole link group at once, and only for it', () => {
    const synced = withChartSync(joined(), 'chart', 'crosshair', true);
    expect(chartSyncOf(panel(synced, 'chart'))).toEqual({ interval: false, crosshair: true, range: false });
    expect(chartSyncOf(panel(synced, 'chart-2'))).toEqual({ interval: false, crosshair: true, range: false });
    expect(panel(synced, 'positions').settings.sync).toBeUndefined();
    // In separate groups the switch reaches the chart alone.
    const apart = withChartSync(two, 'chart', 'crosshair', true);
    expect(chartSyncOf(panel(apart, 'chart-2')).crosshair).toBe(false);
    expect(chartFollowers(apart, 'chart', 'crosshair')).toEqual([]);
  });

  it('follows only charts in the same group with the part on', () => {
    let layout = withChartSync(joined(), 'chart', 'interval', true);
    expect(chartFollowers(layout, 'chart', 'interval').map((one) => one.id)).toEqual(['chart-2']);
    expect(chartFollowers(layout, 'chart', 'range')).toEqual([]);
    layout = withChartSync(layout, 'chart-2', 'interval', false);
    expect(chartFollowers(layout, 'chart', 'interval')).toEqual([]);
  });

  it("gives a chart's interval and range to the charts following its interval, keeping their other settings", () => {
    const base = withChartSync(joined(), 'chart', 'interval', true);
    const layout = {
      ...base,
      panels: base.panels.map((one) => (one.id === 'chart-2' ? { ...one, settings: { ...one.settings, volume: false } } : one)),
    };
    const next = withChartView(layout, 'chart', { interval: '4h', range: null });
    expect(panel(next, 'chart').settings).toMatchObject({ interval: '4h', range: null });
    expect(panel(next, 'chart-2').settings).toMatchObject({ interval: '4h', range: null, volume: false, sync: { interval: true } });
    // Not synced: the other chart keeps its own.
    const own = withChartView(joined(), 'chart', { interval: '4h', range: null });
    expect(panel(own, 'chart-2').settings.interval).toBeUndefined();
  });

  it('wires crosshair and range only between charts of one group that both have the part on', () => {
    const chart = (id: string, group: string | null, crosshair: boolean, range = false): SyncedChart => ({
      id,
      host: null,
      group,
      crosshair,
      range,
    });
    const charts = [
      chart('a', 'green', true, true),
      chart('b', 'green', true),
      chart('c', 'green', false, true),
      chart('d', 'blue', true),
      chart('e', null, true),
    ];
    expect(syncFollowers(charts, 'a', 'crosshair').map((one) => one.id)).toEqual(['b']);
    expect(syncFollowers(charts, 'a', 'range').map((one) => one.id)).toEqual(['c']);
    expect(syncFollowers(charts, 'c', 'crosshair')).toEqual([]);
    expect(syncFollowers(charts, 'e', 'crosshair')).toEqual([]);
  });
});
