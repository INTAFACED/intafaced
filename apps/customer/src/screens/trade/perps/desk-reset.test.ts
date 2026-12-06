// Reset settings, for the whole desk: every field of the desk settings record is either put back or kept, by name, and what is kept is
// the drawings alone; a field in neither list fails here, so a field added later can't slip past Reset unseen.
import { describe, expect, it } from 'vitest';
import {
  deskChartPanelSchema,
  deskChartSettingsSchema,
  deskSettingsValueSchema,
  type DeskSettingsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { DEFAULT_CHART_SETTINGS } from '../../charts/chart-settings';
import { EMPTY_STORE, addStudy, type StudyStore } from '../../charts/studies/model';
import type { DrawingDoc } from '../../charts/drawings/model';
import { CHART_RESET_PLAN, DESK_RESET_PLAN, PANEL_RESET_PLAN, withDeskReset } from './desk-reset';
import { chartSwitchesOf, comparisonsOf, drawingsOf, studiesOf } from './desk-chart-record';
import { chartLookOf } from '../../charts/chart-look';

const roundTrip = (value: DeskSettingsValue) => deskSettingsValueSchema.parse(JSON.parse(JSON.stringify(value)));
const sorted = (keys: Iterable<string>) => [...keys].sort();

describe('Reset desk names every field of the record', () => {
  it.each([
    ['the record', deskSettingsValueSchema.shape, DESK_RESET_PLAN],
    ['the chart', deskChartSettingsSchema.shape, CHART_RESET_PLAN],
    ['one chart’s own', deskChartPanelSchema.shape, PANEL_RESET_PLAN],
  ] as const)('%s: each field is reset or kept, none in neither', (_name, shape, plan) => {
    expect(sorted(Object.keys(plan))).toEqual(sorted(Object.keys(shape)));
  });

  it('a field in neither list fails the check', () => {
    const grown = deskChartSettingsSchema.extend({ newThing: deskChartSettingsSchema.shape.showName });
    expect(sorted(Object.keys(CHART_RESET_PLAN))).not.toEqual(sorted(Object.keys(grown.shape)));
  });

  it('keeps the drawings alone', () => {
    const kept = (plan: Record<string, string>) => Object.keys(plan).filter((key) => plan[key] === 'kept');
    expect(kept(DESK_RESET_PLAN)).toEqual([]);
    expect(kept(CHART_RESET_PLAN)).toEqual(['drawings']);
    expect(kept(PANEL_RESET_PLAN)).toEqual(['drawings']);
  });
});

const doc = (id: string): DrawingDoc => ({
  version: 1,
  drawings: [{ id, kind: 'trend', points: [{ time: 1764576000, price: '60000.5' }], tone: 'accent', locked: false, hidden: false }],
  groups: [],
  hiddenAll: false,
});
const withRsi = (): StudyStore => addStudy(EMPTY_STORE, 'rsi');

describe('withDeskReset', () => {
  const full: DeskSettingsValue = roundTrip({
    orders: { perpetual: { timeInForce: 'IOC', sizeUnit: 'quote' }, option: { timeInForce: 'FOK' } },
    sorts: { 'desk:positions': { columnId: 'size', direction: 'asc' } },
    keys: { off: true, bound: { buyMarket: { code: 'KeyJ', shift: false, alt: false } } },
    chart: {
      gridLines: false,
      logScale: true,
      mode: 'line',
      lineColour: 'pink',
      interval: '4h',
      drawingSnap: true,
      intervalFavourites: ['5m', '1h'],
      studies: withRsi(),
      compare: { 'BTC-PERP': ['ETH-PERP'] },
      drawings: { 'BTC-PERP': doc('a') },
      panels: {
        'chart-1-abc': { studies: withRsi(), compare: { 'BTC-PERP': [] }, drawings: { 'BTC-PERP': doc('b') } },
        'chart-2-abc': { compare: { 'ETH-PERP': ['BTC-PERP'] } },
      },
    },
  } as DeskSettingsValue);

  it('puts every listed setting back and leaves the drawings, the desk’s and each chart’s', () => {
    const reset = roundTrip(withDeskReset(full));
    expect(reset.orders).toBeUndefined();
    expect(reset.sorts).toBeUndefined();
    expect(reset.keys).toBeUndefined();
    expect(reset.chart?.intervalFavourites).toBeUndefined();
    expect(reset.chart?.interval).toBeUndefined();
    expect(reset.chart?.drawingSnap).toBeUndefined();
    expect(reset.chart?.compare).toBeUndefined();
    expect(chartLookOf(reset)).toEqual(chartLookOf({}));
    // The drawings stay, the desk's and the first chart's; the second chart had none and keeps no entry.
    expect(drawingsOf(reset, 'BTC-PERP')).toEqual(doc('a'));
    expect(drawingsOf(reset, 'BTC-PERP', 'chart-1-abc')).toEqual(doc('b'));
    expect(reset.chart?.panels).toEqual({ 'chart-1-abc': { drawings: { 'BTC-PERP': doc('b') } } });
    // Each chart's indicators and comparisons are the desk's defaults again: none.
    expect(comparisonsOf(reset, 'ETH-PERP', 'chart-2-abc')).toEqual([]);
    expect(studiesOf(reset, EMPTY_STORE, 'chart-1-abc').studies).toEqual([]);
  });

  it('writes the switches and indicators at their defaults, so this device’s old ones don’t come back', () => {
    const reset = withDeskReset(full);
    expect(studiesOf(full, EMPTY_STORE).studies).not.toEqual([]);
    const device = { gridLines: false, showName: false };
    expect(chartSwitchesOf(reset, device)).toEqual(DEFAULT_CHART_SETTINGS);
    expect(studiesOf(reset, withRsi()).studies).toEqual([]);
  });

  it('on an empty record gives a record the account accepts', () => {
    expect(() => roundTrip(withDeskReset({}))).not.toThrow();
    expect(withDeskReset(withDeskReset(full))).toEqual(withDeskReset(full));
  });
});
