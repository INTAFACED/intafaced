// @vitest-environment happy-dom
// The perp desk chart's settings, comparisons and drawings, kept in the account's desk settings record: what the desk
// writes is what the account's door accepts, and reading it back gives the same settings, comparisons and drawings.
import { describe, expect, it } from 'vitest';
import { DESK_SETTINGS_NAMESPACE, deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
import { deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, type DrawingDoc } from '../../charts/drawings/model';
import {
  chartSwitchesOf,
  comparisonsOf,
  deskStudies,
  drawingsOf,
  studiesOf,
  withChartSwitches,
  withComparisons,
  withDrawings,
  withStudies,
} from './desk-chart-record';
import { STUDIES } from '../../charts/studies/catalogue';
import { EMPTY_STORE, FRESH_STORE, addStudy, type StudyStore } from '../../charts/studies/model';
import { readStudies } from '../../charts/templates';
import { CHART_SETTING_KEYS, DEFAULT_CHART_SETTINGS, chartSettingsKey, readDeviceChartSettings } from '../../charts/chart-settings';

/** Through the wire and the door's own check, as a second device reads it. */
const stored = (value: unknown) => {
  const parsed = deskSettingsPreferenceSchema.parse(JSON.parse(JSON.stringify({ namespace: DESK_SETTINGS_NAMESPACE, version: 4, value })));
  return parsed.value!;
};

const DOC: DrawingDoc = {
  version: 1,
  drawings: [
    {
      id: 'd1',
      kind: 'trend',
      points: [
        { time: 1764576000, price: '60000.5' },
        { time: 1764579600, price: '60120' },
      ],
      tone: 'accent',
      locked: false,
      hidden: false,
      groupId: 'g1',
    },
    {
      id: 'd2',
      kind: 'text',
      points: [{ time: 1764576000, price: '59000' }],
      text: 'TEST note',
      size: 14,
      tone: 'text',
      locked: true,
      hidden: false,
    },
  ],
  groups: [{ id: 'g1', name: 'Range', hidden: false }],
  hiddenAll: false,
};

describe("the perp desk chart's saved comparisons", () => {
  it('round-trips through the account: added in order, read back the same on another device', () => {
    const value = withComparisons({}, 'BTC-PERP', ['ETH-PERP', 'SOL-PERP']);
    expect(comparisonsOf(stored(value), 'BTC-PERP')).toEqual(['ETH-PERP', 'SOL-PERP']);
    const removed = withComparisons(stored(value), 'BTC-PERP', ['SOL-PERP']);
    expect(comparisonsOf(stored(removed), 'BTC-PERP')).toEqual(['SOL-PERP']);
  });

  it("keeps each market's comparisons apart and leaves the record's other settings as they were", () => {
    const start = stored({ orders: { perpetual: { timeInForce: 'GTC' } }, chart: { interval: '4h', gridLines: false } });
    const both = stored(withComparisons(withComparisons(start, 'BTC-PERP', ['ETH-PERP']), 'ETH-PERP', ['BTC-PERP']));
    expect(comparisonsOf(both, 'BTC-PERP')).toEqual(['ETH-PERP']);
    expect(comparisonsOf(both, 'ETH-PERP')).toEqual(['BTC-PERP']);
    expect(both.orders).toEqual({ perpetual: { timeInForce: 'GTC' } });
    expect(both.chart?.interval).toBe('4h');
    expect(both.chart?.gridLines).toBe(false);
    // The last one removed drops the market's entry; a market never compared reads none.
    const cleared = stored(withComparisons(both, 'BTC-PERP', []));
    expect(cleared.chart?.compare).toEqual({ 'ETH-PERP': ['BTC-PERP'] });
    expect(comparisonsOf(cleared, 'SOL-PERP')).toEqual([]);
  });

  it('never writes the market compared with itself, or one market twice', () => {
    expect(comparisonsOf(stored(withComparisons({}, 'BTC-PERP', ['BTC-PERP', 'ETH-PERP', 'ETH-PERP'])), 'BTC-PERP')).toEqual(['ETH-PERP']);
    // The door refuses such a record from anywhere else.
    expect(deskSettingsValueSchema.safeParse({ chart: { compare: { 'BTC-PERP': ['BTC-PERP'] } } }).success).toBe(false);
    expect(deskSettingsValueSchema.safeParse({ chart: { compare: { 'BTC-PERP': ['ETH-PERP', 'ETH-PERP'] } } }).success).toBe(false);
  });
});

describe("the perp desk chart's saved drawings", () => {
  it('round-trips through the account: the drawings, their group and the hide-all switch, per market', () => {
    const value = stored(withDrawings({}, 'BTC-PERP', DOC));
    expect(drawingsOf(value, 'BTC-PERP')).toEqual(DOC);
    expect(drawingsOf(value, 'ETH-PERP')).toEqual(EMPTY_DOC);
    const hidden = stored(withDrawings(value, 'BTC-PERP', { ...DOC, hiddenAll: true }));
    expect(drawingsOf(hidden, 'BTC-PERP').hiddenAll).toBe(true);
  });

  it('drops the entry of a chart cleared of drawings', () => {
    const value = stored(withDrawings(withDrawings({}, 'BTC-PERP', DOC), 'BTC-PERP', EMPTY_DOC));
    expect(value.chart?.drawings).toEqual({});
  });

  it('is refused by the door with a field the chart does not keep', () => {
    const bad = { ...DOC, drawings: [{ ...DOC.drawings[0]!, colour: 'red' }] };
    expect(deskSettingsValueSchema.safeParse({ chart: { drawings: { 'BTC-PERP': bad } } }).success).toBe(false);
  });
});

describe("the perp desk chart's settings, moved from the device to the account", () => {
  for (const key of CHART_SETTING_KEYS) {
    it(`round-trips ${key} through the account, the others kept`, () => {
      const flipped = { ...DEFAULT_CHART_SETTINGS, [key]: !DEFAULT_CHART_SETTINGS[key] };
      const value = stored(withChartSwitches({ orders: { perpetual: { timeInForce: 'GTC' } } }, flipped));
      expect(chartSwitchesOf(value, {})).toEqual(flipped);
      expect(value.orders).toEqual({ perpetual: { timeInForce: 'GTC' } });
    });
  }

  it('keeps the chart’s comparisons and drawings when the switches are written', () => {
    const value = stored(
      withChartSwitches(withDrawings(withComparisons({}, 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC), DEFAULT_CHART_SETTINGS),
    );
    expect(comparisonsOf(value, 'BTC-PERP')).toEqual(['ETH-PERP']);
    expect(drawingsOf(value, 'BTC-PERP')).toEqual(DOC);
  });

  it('carries this device’s value over where the account has none; the account’s wins where it has one', () => {
    const device = { gridLines: false, logScale: true, showTime: false };
    const fresh = chartSwitchesOf({}, device);
    expect(fresh).toEqual({ ...DEFAULT_CHART_SETTINGS, gridLines: false, logScale: true, showTime: false });
    // The first write keeps what was carried over, so the account holds it from then on.
    const written = stored(withChartSwitches({}, { ...fresh, priceScale: false }));
    expect(chartSwitchesOf(written, {})).toEqual({ ...fresh, priceScale: false });
    expect(chartSwitchesOf(stored({ chart: { gridLines: true } }), device).gridLines).toBe(true);
  });

  it('reads only the booleans this device stored for this person, under the full chart’s key', () => {
    localStorage.setItem(chartSettingsKey('u-1'), JSON.stringify({ gridLines: false, logScale: 'yes', other: true }));
    localStorage.setItem(chartSettingsKey('u-2'), JSON.stringify({ timeScale: false }));
    expect(readDeviceChartSettings('u-1')).toEqual({ gridLines: false });
    expect(readDeviceChartSettings('u-3')).toEqual({});
    localStorage.setItem(chartSettingsKey('u-3'), '{not json');
    expect(readDeviceChartSettings('u-3')).toEqual({});
    localStorage.clear();
  });
});

describe('the desk’s indicators in the account record (#12906)', () => {
  it('the account accepts every indicator the desk lists, as added with its defaults and as removed and remembered', () => {
    for (const { kind } of STUDIES) {
      const added = addStudy(deskStudies(EMPTY_STORE), kind);
      expect(deskSettingsValueSchema.safeParse(withStudies({}, added)).success, kind).toBe(true);
      const kept = stored(withStudies({}, added));
      expect(studiesOf(kept, FRESH_STORE), kind).toEqual(added);
    }
  });

  it('a rating kept on this device under the old weight names reaches the account under today’s, its weights kept', () => {
    const key = 'charts-studies:u1:desk-12906';
    const weights = { 'w.sma20': '2', 'w.macd': '0.5' };
    const old = {
      studies: [{ id: 'rating-1', kind: 'rating', inputs: weights, color: 'ma-1', hiddenOn: [] }],
      remembered: { rating: { inputs: weights, color: 'ma-2' } },
      legendAlways: false,
    };
    localStorage.setItem(key, JSON.stringify(old));
    const device: StudyStore = readStudies(key);
    expect(device.studies[0]?.inputs).toEqual({ wSma20: '2', wMacd: '0.5' });
    expect(device.remembered.rating?.inputs).toEqual({ wSma20: '2', wMacd: '0.5' });
    expect(deskSettingsValueSchema.safeParse(withStudies({}, device)).success).toBe(true);
    localStorage.removeItem(key);
  });
});
