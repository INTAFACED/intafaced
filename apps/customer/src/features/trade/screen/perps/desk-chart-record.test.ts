// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { DESK_SETTINGS_NAMESPACE, deskSettingsValueSchema, type DeskSettingsValue } from '@intafaced/contracts/desk-settings-preferences';
import { deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, type DrawingDoc } from '../../../charts';
import { drawingsKey, readDoc, writeDoc } from '../../../charts';
import { workbenchId } from '../../../charts';
import { comparisonsOf, deskStudies, drawingsOf, studiesOf, withComparisons, withDrawings, withStudies } from './desk-chart-record';
import { DESK_CHART_PANELS_MAX } from '@intafaced/contracts/desk-settings-preferences';
import { STUDIES } from '../../../charts';
import { EMPTY_STORE, FRESH_STORE, addStudy, type StudyStore } from '../../../charts';
import { readStudies } from '../../../charts';
import { copyCharts } from './frame/desk-copies';
import { summitDesk } from '../summit/desk-plan';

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

describe("a person's drawings from the Charts room, on the desk", () => {
  const ROOM_DOC: DrawingDoc = { ...DOC, drawings: [DOC.drawings[1]!], groups: [] };
  const roomKey = (userId: string, symbol: string) => drawingsKey(userId, workbenchId(''), symbol);
  const keptInRoom = (userId: string, symbol: string, doc: DrawingDoc) =>
    expect(writeDoc(localStorage, roomKey(userId, symbol), doc)).toBe(true);
  const room = (userId: string, symbol: string) => readDoc(localStorage, roomKey(userId, symbol));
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
    expect(shownOnDesk(stored({}), 'BTC-PERP', 'chart-a', room('u1', 'BTC-PERP'))).toEqual(ROOM_DOC);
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
    expect(stored(withDrawings(cleared, 'ETH-PERP', EMPTY_DOC)).chart?.drawings).toEqual({ 'BTC-PERP': EMPTY_DOC });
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
    expect(value.chart?.studies).toBeUndefined();
    expect(value.chart?.compare).toBeUndefined();
    expect(value.chart?.drawings).toBeUndefined();
  });

  // Catches: a valid duplicate can share the original's drawing id and erase both charts on the next edit.
  it('copies studies, comparisons and drawings without sharing future changes, even on a same-millisecond copy', () => {
    const source = summitDesk({
      plan: 'trade',
      width: 1440,
      market: { symbol: 'BTC-PERP', venue: 'venue', kind: 'perpetual' },
      others: [],
    });
    const original = source.panels.find((p) => p.type === 'chart')!;
    original.settings.chartId = A;
    const value = withDrawings(withComparisons(withStudies({}, sma, { id: A }), 'BTC-PERP', ['ETH-PERP'], { id: A }), 'BTC-PERP', DOC, {
      id: A,
    });
    const { desk, records } = copyCharts(source, value, parseInt(A.split('-')[1]!, 36));
    const id = String(desk.panels.find((p) => p.type === 'chart')!.settings.chartId);
    expect(id).not.toBe(A);
    expect(original.settings.chartId).toBe(A);
    const joined = stored({ chart: { panels: { ...value.chart?.panels, ...records } } });
    expect(studiesOf(joined, FRESH_STORE, id)).toEqual(sma);
    expect(comparisonsOf(joined, 'BTC-PERP', id)).toEqual(['ETH-PERP']);
    expect(drawingsOf(joined, 'BTC-PERP', id)).toEqual(DOC);
    const after = stored(withDrawings(joined, 'BTC-PERP', EMPTY_DOC, { id }));
    expect(drawingsOf(after, 'BTC-PERP', A)).toEqual(DOC);
    expect(drawingsOf(after, 'BTC-PERP', id)).toEqual(EMPTY_DOC);
  });

  it('a chart nobody changed shows what the desk shows today: the shared settings', () => {
    const today = stored(withDrawings(withComparisons(withStudies({}, sma), 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC));
    for (const id of [null, A]) {
      expect(studiesOf(today, FRESH_STORE, id)).toEqual(studiesOf(today, FRESH_STORE));
      expect(comparisonsOf(today, 'BTC-PERP', id)).toEqual(['ETH-PERP']);
      expect(drawingsOf(today, 'BTC-PERP', id)).toEqual(DOC);
    }
    expect(studiesOf({}, rsi, A)).toEqual(studiesOf({}, rsi));
  });

  it('keeps an emptied chart empty instead of falling back to the shared settings', () => {
    const today = stored(withDrawings(withComparisons({}, 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC));
    const cleared = stored(withComparisons(withDrawings(today, 'BTC-PERP', EMPTY_DOC, { id: A }), 'BTC-PERP', [], { id: A }));
    expect(drawingsOf(cleared, 'BTC-PERP', A)).toEqual(EMPTY_DOC);
    expect(comparisonsOf(cleared, 'BTC-PERP', A)).toEqual([]);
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
    expect(kept).not.toContain(ids[10]);
  });
});
