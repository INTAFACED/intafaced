// Issue 13043 (J-charts-desk-08 #3 on the desk): a chart's interval, crosshair and dates in view follow the other charts of
// its link group, each part once switched on; a chart outside the group, or with the part off, neither leads nor follows.
import { describe, expect, it } from 'vitest';
import { DESK_PERP_PRESETS, type DeskLinkContext, type DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { chartSyncOf, joinColour, withChartSync, withChartView } from './layouts';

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
});
