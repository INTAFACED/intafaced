// @vitest-environment happy-dom
// The perp desk chart's settings, comparisons and drawings, kept in the account's desk settings record: what the desk
// writes is what the account's door accepts, and reading it back gives the same settings, comparisons and drawings.
import { describe, expect, it } from 'vitest';
import { DESK_SETTINGS_NAMESPACE, deskSettingsValueSchema, type DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import { deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, type DrawingDoc } from '../../charts/drawings/model';
import { drawingsKey, readDoc, writeDoc } from '../../charts/drawings/store';
import { workbenchId } from '../../charts/workbench';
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
import { DESK_CHART_PANELS_MAX } from '@intafaced/contracts/desk-settings-preferences';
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

// Issue 13043: the Charts room keeps a person's drawings on this device (its first chart, the workbench `/charts/:symbol`
// opens); the desk kept only the account's, so drawings made in the room never showed on the desk.
describe("a person's drawings from the Charts room, on the desk", () => {
  const ROOM_DOC: DrawingDoc = { ...DOC, drawings: [DOC.drawings[1]!], groups: [] };
  /** Kept the way the room keeps them: its own key for the workbench `/charts/BTC-PERP` opens, on this device. */
  const roomKey = (userId: string, symbol: string) => drawingsKey(userId, workbenchId(''), symbol);
  const keptInRoom = (userId: string, symbol: string, doc: DrawingDoc) =>
    expect(writeDoc(localStorage, roomKey(userId, symbol), doc)).toBe(true);
  /** The room's drawings for the market, as the desk is given them. */
  const room = (userId: string, symbol: string) => readDoc(localStorage, roomKey(userId, symbol));
  // The desk's reads with the room's drawings passed in (typed by hand, so this file loads on code that takes none).
  const shownOnDesk: (value: DeskSettingsValue, symbol: string, chart: string | null, room: DrawingDoc) => DrawingDoc = drawingsOf;
  const keptOnDesk: (value: DeskSettingsValue, symbol: string, doc: DrawingDoc, chart: undefined, room: DrawingDoc) => DeskSettingsValue =
    withDrawings;

  it("show on the desk's chart of that market, and on no other, until the account keeps a set for it", () => {
    localStorage.clear();
    keptInRoom('u1', 'BTC-PERP', ROOM_DOC);
    expect(room('u1', 'BTC-PERP')).toEqual(ROOM_DOC);
    expect(room('u2', 'BTC-PERP')).toEqual(EMPTY_DOC);
    expect(shownOnDesk(stored({}), 'BTC-PERP', null, room('u1', 'BTC-PERP'))).toEqual(ROOM_DOC);
    expect(shownOnDesk(stored({}), 'ETH-PERP', null, room('u1', 'ETH-PERP'))).toEqual(EMPTY_DOC);
    // A chart with a place of its own and nothing kept for this market shows them too.
    expect(shownOnDesk(stored({}), 'BTC-PERP', 'chart-a', room('u1', 'BTC-PERP'))).toEqual(ROOM_DOC);
    // Once the account keeps a set for the market, that set is shown.
    const kept = stored(keptOnDesk({}, 'BTC-PERP', DOC, undefined, room('u1', 'BTC-PERP')));
    expect(shownOnDesk(kept, 'BTC-PERP', null, room('u1', 'BTC-PERP'))).toEqual(DOC);
  });

  it('cleared on the desk, they stay cleared: the empty set is kept for that market alone', () => {
    localStorage.clear();
    keptInRoom('u1', 'BTC-PERP', ROOM_DOC);
    const fromRoom = room('u1', 'BTC-PERP');
    const cleared = stored(keptOnDesk(withDrawings({}, 'ETH-PERP', DOC), 'BTC-PERP', EMPTY_DOC, undefined, fromRoom));
    expect(shownOnDesk(cleared, 'BTC-PERP', null, fromRoom)).toEqual(EMPTY_DOC);
    expect(drawingsOf(cleared, 'ETH-PERP')).toEqual(DOC);
    // Where the room keeps none, a cleared market still drops its entry.
    expect(stored(withDrawings(cleared, 'ETH-PERP', EMPTY_DOC)).chart?.drawings).toEqual({ 'BTC-PERP': EMPTY_DOC });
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

describe('each chart keeps its own indicators, comparisons and drawings (#12941)', () => {
  // Chart ids as the desk makes them (newChartId): the panel's id and the moment, in base 36.
  const A = 'chart-mipsxa00';
  const B = 'chart-2-mipt9s00';
  const sma = addStudy(deskStudies(EMPTY_STORE), 'sma');
  const rsi = addStudy(deskStudies(EMPTY_STORE), 'rsi');

  it('two charts of one market differ, through the account and back', () => {
    let value = stored(withStudies({}, sma, { id: A }));
    value = stored(withStudies(value, rsi, { id: B }));
    value = stored(withComparisons(value, 'BTC-PERP', ['ETH-PERP'], { id: A }));
    value = stored(withComparisons(value, 'BTC-PERP', ['SOL-PERP'], { id: B }));
    value = stored(withDrawings(value, 'BTC-PERP', DOC, { id: A }));
    expect(studiesOf(value, FRESH_STORE, A)).toEqual(sma);
    expect(studiesOf(value, FRESH_STORE, B)).toEqual(rsi);
    expect(comparisonsOf(value, 'BTC-PERP', A)).toEqual(['ETH-PERP']);
    expect(comparisonsOf(value, 'BTC-PERP', B)).toEqual(['SOL-PERP']);
    expect(drawingsOf(value, 'BTC-PERP', A)).toEqual(DOC);
    expect(drawingsOf(value, 'BTC-PERP', B)).toEqual(EMPTY_DOC);
    // The shared settings are untouched.
    expect(value.chart?.studies).toBeUndefined();
    expect(value.chart?.compare).toBeUndefined();
    expect(value.chart?.drawings).toBeUndefined();
  });

  it('a chart nobody changed shows what the desk shows today: the shared settings', () => {
    const today = stored(withDrawings(withComparisons(withStudies({}, sma), 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC));
    for (const id of [null, A]) {
      expect(studiesOf(today, FRESH_STORE, id)).toEqual(studiesOf(today, FRESH_STORE));
      expect(comparisonsOf(today, 'BTC-PERP', id)).toEqual(['ETH-PERP']);
      expect(drawingsOf(today, 'BTC-PERP', id)).toEqual(DOC);
    }
    // And with nothing kept at all, this device's indicators, as before.
    expect(studiesOf({}, rsi, A)).toEqual(studiesOf({}, rsi));
  });

  it('keeps an emptied chart empty instead of falling back to the shared settings', () => {
    const today = stored(withDrawings(withComparisons({}, 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC));
    const cleared = stored(withComparisons(withDrawings(today, 'BTC-PERP', EMPTY_DOC, { id: A }), 'BTC-PERP', [], { id: A }));
    expect(drawingsOf(cleared, 'BTC-PERP', A)).toEqual(EMPTY_DOC);
    expect(comparisonsOf(cleared, 'BTC-PERP', A)).toEqual([]);
    // The shared ones, and so every other chart, keep theirs.
    expect(drawingsOf(cleared, 'BTC-PERP')).toEqual(DOC);
    expect(comparisonsOf(cleared, 'BTC-PERP', B)).toEqual(['ETH-PERP']);
  });

  it('a write starts from the record as it is now, so another chart’s change made meanwhile stays', () => {
    const before = stored(withStudies({}, sma, { id: A }));
    const meanwhile = stored(withStudies(before, rsi, { id: B }));
    const after = stored(withComparisons(meanwhile, 'BTC-PERP', ['ETH-PERP'], { id: A }));
    expect(studiesOf(after, FRESH_STORE, B)).toEqual(rsi);
    expect(studiesOf(after, FRESH_STORE, A)).toEqual(sma);
  });

  it('over the cap, drops the charts no layout uses first, then the oldest, never the one written', () => {
    let value = {};
    const ids = Array.from({ length: DESK_CHART_PANELS_MAX }, (_, n) => `chart-${n}-${(1_000 + n).toString(36)}`);
    for (const id of ids) value = withComparisons(value, 'BTC-PERP', [], { id });
    const live = new Set(ids.slice(0, 10));
    const fresh = `chart-new-${(5_000).toString(36)}`;
    const full = stored(withComparisons(value, 'BTC-PERP', ['ETH-PERP'], { id: fresh, live }));
    const kept = Object.keys(full.chart?.panels ?? {});
    expect(kept).toHaveLength(DESK_CHART_PANELS_MAX);
    expect(kept).toContain(fresh);
    for (const id of live) expect(kept).toContain(id);
    // The oldest one no layout uses went.
    expect(kept).not.toContain(ids[10]);
  });
});
