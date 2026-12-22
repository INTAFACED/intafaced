import { describe, expect, it } from 'vitest';
import type { DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { deskWorkspaceV2Schema } from '@intafaced/contracts/desk-layouts-preferences';
import type { DrawingDoc } from '../../../charts';
import { drawingsOf } from './desk-chart-record';
import type { DeskSettingsValue } from './desk-settings';
import {
  drawingPeers,
  seeShared,
  sendShared,
  sharedDrawingsOf,
  withDrawingShare,
  withSharedDrawings,
  type SharedTurn,
} from './desk-drawing-share';

const line = (id: string): DrawingDoc['drawings'][number] => ({
  id,
  kind: 'horizontal',
  points: [{ time: 1_790_000_000, price: '60000' }],
  tone: 'accent',
  locked: false,
  hidden: false,
});
const doc = (...ids: string[]): DrawingDoc => ({ version: 1, drawings: ids.map(line), groups: [], hiddenAll: false });
const ids = (of: DrawingDoc) => of.drawings.map((one) => one.id);

const chart = (id: string, x: number, settings: DeskWorkspaceV2['panels'][number]['settings'] = {}) => ({
  id,
  type: 'chart',
  settings,
  grid: { x, y: 0, w: 6, h: 24 },
});
const GREEN = { symbol: 'BTC-PERP', venue: 'venue', kind: 'perpetual' as const };
const desk: DeskWorkspaceV2 = {
  v: 2,
  columns: 24,
  panels: [
    chart('chart', 0),
    chart('chart-2', 6),
    chart('chart-3', 12),
    { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: 0, w: 6, h: 24 } },
  ],
  links: {
    members: { chart: 'green', 'chart-2': 'green', 'chart-3': 'blue', order: 'green' },
    groups: { green: GREEN, blue: { ...GREEN, symbol: 'ETH-PERP' } },
  },
};
const idOf = (of: DeskWorkspaceV2, panelId: string) => of.panels.find((one) => one.id === panelId)!.settings.chartId as string;

describe('drawings shared by linked charts', () => {
  // Catches: one chart's drawings turning up on another nobody linked, or a layout with a shared set that can't be saved.
  it('nothing is shared until asked, and then only by charts of the same colour, in a layout that can be saved', () => {
    expect(drawingPeers(desk, 'chart')).toEqual([]);
    const shared = withDrawingShare(desk, 'chart', true, 1_790_000_000_000);
    expect(drawingPeers(shared, 'chart')).toEqual([idOf(shared, 'chart-2')]);
    expect(drawingPeers(shared, 'chart-2')).toEqual([idOf(shared, 'chart')]);
    expect(drawingPeers(shared, 'chart-3')).toEqual([]);
    expect(shared.panels.find((one) => one.id === 'order')!.settings).toEqual({});
    expect(deskWorkspaceV2Schema.safeParse(shared).success).toBe(true);
    expect(drawingPeers(withDrawingShare(shared, 'chart-2', false, 1_790_000_000_000), 'chart')).toEqual([]);
  });

  // Catches: a line removed on one chart that comes back from the other, or one chart's lines lost when sharing starts.
  it('sharing brings both charts’ lines together, and a line removed on one is gone from both', () => {
    const a = { id: 'chart-a' };
    const live = new Set(['chart-a', 'chart-b']);
    let value: DeskSettingsValue = {};
    value = withSharedDrawings(value, 'BTC-PERP', doc('one'), { ...a, live }, []);
    value = withSharedDrawings(value, 'BTC-PERP', doc('two'), { id: 'chart-b', live }, []);
    expect(ids(drawingsOf(value, 'BTC-PERP', 'chart-a'))).toEqual(['one']);
    expect(ids(sharedDrawingsOf(value, 'BTC-PERP', 'chart-a', ['chart-b']))).toEqual(['one', 'two']);
    expect(ids(sharedDrawingsOf(value, 'BTC-PERP', 'chart-b', ['chart-a']))).toEqual(['two', 'one']);
    value = withSharedDrawings(value, 'BTC-PERP', doc('two'), { ...a, live }, ['chart-b']);
    expect(ids(sharedDrawingsOf(value, 'BTC-PERP', 'chart-a', ['chart-b']))).toEqual(['two']);
    expect(ids(sharedDrawingsOf(value, 'BTC-PERP', 'chart-b', ['chart-a']))).toEqual(['two']);
    expect(ids(sharedDrawingsOf(value, 'ETH-PERP', 'chart-b', ['chart-a']))).toEqual([]);
  });

  // Catches: a line that jumps back while the trader still draws, because the chart took its own save for somebody else's.
  it('a chart drawn on twice before the first save lands is not redrawn by its own saves, and is by another chart’s', () => {
    let seen: SharedTurn = { text: 'start', turn: 0, sent: [] };
    seen = sendShared(sendShared(seen, 'one line'), 'two lines');
    seen = seeShared(seen, 'one line', true);
    expect(seen.turn).toBe(0);
    seen = seeShared(seen, 'two lines', true);
    expect(seen.turn).toBe(0);
    expect(seen.sent).toEqual([]);
    expect(seeShared(seen, 'their line', true).turn).toBe(1);
    expect(seeShared(seen, 'their line', false).turn).toBe(0);
  });
});
